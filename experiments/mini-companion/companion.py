"""Local companion process. One protocol per invocation. No automatic forwarding."""
import argparse, asyncio, json, logging, os, re, sys, threading, time
from pathlib import Path

def emit(event, **fields):
    print(json.dumps(dict(event=event, **fields), ensure_ascii=True),flush=True)

def body(text):
    if (not isinstance(text,str) or not text.strip() or not text.isprintable()
            or len(text.encode('utf8'))>120):
        raise ValueError('one line, 1–120 UTF-8 bytes')
    return text

def incoming(text):
    return isinstance(text,str) and text.isprintable() and 0<len(text.encode('utf8'))<=512

class Meshtastic:
    def __init__(self,chan):
        self.chan=chan
    def receive(self,packet,interface,**kwargs):
        if interface is not self.radio or packet.get('to')!=0xffffffff or packet.get('channel',0)!=self.chan:return
        decoded=packet.get('decoded',{})
        text=decoded.get('text')
        if decoded.get('portnum')=='TEXT_MESSAGE_APP' and incoming(text):
            emit('received',channel=self.chan,text=text)
    async def start(self,args):
        from meshtastic.serial_interface import SerialInterface
        from pubsub import pub
        self.radio=SerialInterface(devPath=args.port)
        pub.subscribe(self.receive,'meshtastic.receive.text')
    async def send(self,text):
        self.radio.sendText(body(text),destinationId='^all',channelIndex=self.chan,wantAck=False)
        emit('submitted',channel=self.chan)
    async def stop(self):
        from pubsub import pub
        pub.unsubscribe(self.receive,'meshtastic.receive.text')
        self.radio.close()

class MeshCore:
    def __init__(self,chan):
        self.chan=chan
    def receive(self,event):
        from meshcore import EventType
        if event.type!=EventType.CHANNEL_MSG_RECV:return
        data=event.payload
        if data.get('channel_idx')==self.chan and data.get('txt_type')==0 and incoming(data.get('text')):
            emit('received',channel=self.chan,text=data['text'])
    async def start(self,args):
        from meshcore import MeshCore as Client,EventType
        self.radio=await Client.create_serial(args.port,auto_reconnect=False)
        self.radio.subscribe(EventType.CHANNEL_MSG_RECV,self.receive)
        await self.radio.start_auto_message_fetching()
    async def send(self,text):
        from meshcore import EventType
        response=await self.radio.commands.send_chan_msg(self.chan,body(text))
        if response.type!=EventType.OK:raise RuntimeError('Radio did not accept message')
        emit('accepted_by_radio',channel=self.chan)
    async def stop(self):
        await self.radio.disconnect()

class Reticulum:
    def __init__(self,peer):
        self.peer=peer
        self.seen={}
        self.lock=threading.Lock()
    async def start(self,args):
        import RNS,LXMF
        home=args.home.resolve()
        home.mkdir(mode=0o700,parents=True,exist_ok=True)
        if not (args.config/'config').is_file():raise ValueError('explicit Reticulum configuration required')
        self.rns=RNS.Reticulum(configdir=str(args.config.resolve()),loglevel=RNS.LOG_NONE)
        self.router=LXMF.LXMRouter(storagepath=str(home/'storage'),autopeer=False)
        key=home/'identity'
        if key.exists():
            identity=RNS.Identity.from_file(str(key))
            if not identity:raise RuntimeError('identity unavailable')
        else:
            identity=RNS.Identity()
            with key.open('xb') as out:
                if os.name!='nt':os.fchmod(out.fileno(),0o600)
                out.write(identity.get_private_key())
        self.source=self.router.register_delivery_identity(identity)
        self.router.register_delivery_callback(self.receive)
        emit('address',address=self.source.hash.hex())
    def receive(self,message):
        if not message.signature_validated or message.source_hash!=self.peer or message.destination_hash!=self.source.hash:return
        try:text=message.content.decode('utf8')
        except UnicodeError:return
        if not incoming(text):return
        with self.lock:
            if message.hash in self.seen:return
            if len(self.seen)>=512:self.seen.pop(next(iter(self.seen)))
            self.seen[message.hash]=True
        emit('received',text=text,signature_valid=True)
    async def send(self,text):
        import RNS,LXMF
        body(text)
        if self.peer is None or self.peer==self.source.hash:raise ValueError('select a peer')
        if not RNS.Transport.has_path(self.peer):
            RNS.Transport.request_path(self.peer)
        for _ in range(80):
            identity=RNS.Identity.recall(self.peer)
            if identity and RNS.Transport.has_path(self.peer):break
            await asyncio.sleep(.2)
        else:raise RuntimeError('no path')
        dest=RNS.Destination(identity,RNS.Destination.OUT,RNS.Destination.SINGLE,'lxmf','delivery')
        if dest.hash!=self.peer:raise ValueError('wrong destination')
        msg=LXMF.LXMessage(dest,self.source,body(text),desired_method=LXMF.LXMessage.DIRECT)
        msg.register_delivery_callback(lambda m:emit('delivered',id=m.hash.hex()))
        msg.register_failed_callback(lambda m:emit('failed',id=m.hash.hex()))
        self.router.handle_outbound(msg)
        emit('submitted',id=msg.hash.hex())
    async def stop(self):
        self.rns.exit_handler()

async def main(args):
    if args.network=='reticulum':
        if not args.config or not args.home or args.port or args.channel is not None:raise ValueError('configuration')
        adapter=Reticulum(bytes.fromhex(args.peer) if args.peer else None)
    else:
        if not args.port or args.channel is None or args.peer or args.config or args.home:raise ValueError('configuration')
        adapter=(Meshtastic if args.network=='meshtastic' else MeshCore)(args.channel)
    await adapter.start(args)
    emit('ready',network=args.network)
    last=-float('inf')
    try:
        while True:
            line=await asyncio.to_thread(sys.stdin.readline)
            if not line:break
            try:
                op=json.loads(line)
                if op=={'quit':True}:break
                if args.network=='reticulum' and op=={'status':True}:
                    import RNS
                    emit('status',routed=bool(adapter.peer and RNS.Transport.has_path(adapter.peer) and RNS.Identity.recall(adapter.peer)))
                    continue
                if not args.allow_send:raise ValueError('receive only')
                if time.monotonic()-last<4:raise ValueError('wait')
                if args.network=='reticulum' and op=={'announce':True}:
                    last=time.monotonic()
                    adapter.router.announce(adapter.source.hash)
                    emit('announce_requested')
                elif isinstance(op,dict) and set(op)=={'send'}:
                    text=body(op['send'])
                    last=time.monotonic()
                    await adapter.send(text)
                else:raise ValueError('command')
            except (ValueError,TypeError):emit('rejected')
            except Exception:emit('unconfirmed')
    finally:await adapter.stop()

if __name__=='__main__':
    p=argparse.ArgumentParser()
    p.add_argument('network',choices=['meshtastic','meshcore','reticulum'])
    p.add_argument('--allow-send',action='store_true')
    p.add_argument('--port')
    p.add_argument('--channel',type=int,choices=range(8))
    p.add_argument('--config',type=Path)
    p.add_argument('--home',type=Path)
    p.add_argument('--peer')
    args=p.parse_args()
    if args.peer and not re.fullmatch('[a-fA-F0-9]{32}',args.peer):p.error('expected LXMF address')
    logging.disable(logging.CRITICAL)
    try:asyncio.run(main(args))
    except Exception as e:
        emit('stopped',reason=type(e).__name__)
        sys.exit(1)
