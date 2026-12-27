"""Two real isolated LXMF peers. Uses loopback only."""
from pathlib import Path
import json,queue,socket,subprocess,sys,tempfile,threading,time
import RNS

class Node:
    def __init__(self,home,peer):
        self.events=queue.Queue()
        self.p=subprocess.Popen([sys.executable,'-u',str(Path(__file__).with_name('companion.py')),
            'reticulum','--config',str(home),'--home',str(home),'--peer',peer,'--allow-send'],
            stdin=subprocess.PIPE,stdout=subprocess.PIPE,text=True)
        threading.Thread(target=self.read,daemon=True).start()
    def read(self):
        for line in self.p.stdout:
            try:self.events.put(json.loads(line))
            except ValueError:continue
        self.events.put({'event':'eof'})
    def command(self,obj):
        self.p.stdin.write(json.dumps(obj)+'\n')
        self.p.stdin.flush()
    def wait(self,name,timeout=300):
        ev=self.events.get(timeout=timeout)
        assert ev['event']==name,(name,ev)
        return ev
    def close(self):
        try:
            self.command({'quit':True})
            self.p.wait(6)
        except (OSError,subprocess.TimeoutExpired):
            self.p.kill()
            self.p.wait()

def exchange(src,dst,text):
    src.command({'send':text})
    mid=src.wait('submitted')['id']
    record=dst.wait('received')
    assert record['text']==text and record['signature_valid']
    assert src.wait('delivered')['id']==mid
    return record

def run(check=exchange):
    with tempfile.TemporaryDirectory() as root:
        with socket.socket() as sock:
            sock.bind(('127.0.0.1',0))
            port=sock.getsockname()[1]
        homes=[Path(root)/x for x in 'AB']
        addresses=[]
        nodes=[]
        for i,home in enumerate(homes):
            home.mkdir()
            key=RNS.Identity()
            key.to_file(str(home/'identity'))
            addresses.append(RNS.Destination.hash(key,'lxmf','delivery').hex())
            iface=('TCPServerInterface\n    listen_ip = 127.0.0.1\n    listen_port' if not i else
                   'TCPClientInterface\n    target_host = 127.0.0.1\n    target_port')
            (home/'config').write_text('[reticulum]\n  enable_transport = No\n  share_instance = No\n'
                '[interfaces]\n  [[lab]]\n    enabled = Yes\n    type = '+iface+' = '+str(port)+'\n')
        try:
            for i,home in enumerate(homes):
                n=Node(home,addresses[1-i])
                nodes.append(n)
                assert n.wait('address')['address']==addresses[i]
                n.wait('ready')
                n.command({'send':' '*5})
                n.wait('rejected')
            time.sleep(2)
            for n in nodes:
                n.command({'announce':True})
            for n in nodes:n.wait('announce_requested')
            for n in nodes:
                for attempt in range(180):
                    n.command({'status':True})
                    if n.wait('status')['routed']:break
                    time.sleep(2)
                else:raise RuntimeError('No local route')
            time.sleep(5)
            for i in (0,1):
                check(nodes[i],nodes[1-i],('Practice A','Practice B')[i])
                print('PASS signed LXMF and delivery proof',i,'to',1-i,flush=True)
        finally:
            for n in nodes:n.close()

if __name__=='__main__':run()
