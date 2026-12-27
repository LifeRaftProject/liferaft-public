"""Exercise native SDKs without opening a serial device."""
import asyncio
from types import SimpleNamespace
import companion as c
from meshcore.commands.messaging import MessagingCommands
from meshcore.reader import MessageReader
from meshcore.events import Event,EventType
from meshtastic.mesh_interface import MeshInterface
from meshtastic.protobuf.mesh_pb2 import MeshPacket
from pubsub import pub

class Capture(MeshInterface):
    def __init__(self):pass
    def _generatePacketId(self):return 42
    def _sendPacket(self,pkt,destinationId,**kw):
        assert destinationId=='^all' and not kw['wantAck']
        pkt.to=0xffffffff
        self.packet=MeshPacket.FromString(pkt.SerializeToString())
        return self.packet
    def close(self):pass

class Wire(MessagingCommands):
    def __init__(self):pass
    async def send(self,data,events):
        self.data=data
        return Event(EventType.OK,{})
    async def dispatch(self,ev):core.receive(ev)

core=c.MeshCore(2)
async def test():
    out=[]
    c.emit=lambda event,**kw:out.append((event,kw))
    for invalid in ('','  ','x\nx','é'*61,[]):
        try:c.body(invalid)
        except ValueError:continue
        raise AssertionError()
    mt=c.Meshtastic(2)
    mt.radio=Capture()
    pub.subscribe(mt.receive,'meshtastic.receive.text')
    await mt.send('practice')
    p=mt.radio.packet
    assert p.channel==2 and p.decoded.portnum==1 and p.decoded.payload==b'practice'
    for channel,to in [(0,p.to),(2,1),(2,p.to)]:
        pub.sendMessage('meshtastic.receive.text',interface=mt.radio,packet={
            'to':to,'channel':channel,'decoded':{'portnum':'TEXT_MESSAGE_APP','text':p.decoded.payload.decode()}})
    await mt.stop()
    assert out==[('submitted',{'channel':2}),('received',{'channel':2,'text':'practice'})],out
    print('PASS Meshtastic protobuf, topic and channel isolation')
    out.clear()
    wire=Wire()
    core.radio=SimpleNamespace(commands=wire)
    await core.send('practice')
    assert wire.data[:3]==bytes([3,0,2]) and wire.data[7:]==b'practice'
    reader=MessageReader(wire)
    for chan,kind in [(1,0),(2,1),(2,0)]:
        await reader.handle_rx(bytearray([8,chan,0,kind])+wire.data[3:])
    assert out==[('accepted_by_radio',{'channel':2}),('received',{'channel':2,'text':'practice'})],out
    print('PASS MeshCore channel command, binary reader and channel isolation')

if __name__=='__main__':asyncio.run(test())
