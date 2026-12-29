package page.liferaft.host;

import java.io.*;
import java.net.*;
import java.nio.charset.StandardCharsets;
import java.util.concurrent.*;

final class GuestServer implements AutoCloseable {
    private final ServerSocket server;
    private final ThreadPoolExecutor workers=new ThreadPoolExecutor(4,4,0,TimeUnit.SECONDS,new ArrayBlockingQueue<>(4));
    private volatile boolean closed; private final java.util.Set<Socket> clients=ConcurrentHashMap.newKeySet();
    private static final byte[] HOME=("<!doctype html><html lang=en><meta charset=utf-8><meta name=viewport content='width=device-width, initial-scale=1'><title>Life Raft</title><body><h1>Life Raft</h1><p>You are connected to an offline community hub.</p><p>Development preview — no emergency library or messaging is loaded yet. For an emergency, contact local emergency services when available.</p><p>Created by Robel</p></body></html>").getBytes(StandardCharsets.UTF_8);
    GuestServer(InetAddress address)throws IOException{
        if(!(address instanceof Inet4Address)||!address.isSiteLocalAddress())throw new IOException("private address required");
        server=new ServerSocket();server.bind(new InetSocketAddress(address,8080),8);
    }
    void start(){new Thread(()->{while(!closed){try{Socket s=server.accept();clients.add(s);if(closed){clients.remove(s);s.close();break;}try{workers.execute(()->{try{serve(s);}finally{clients.remove(s);}});}catch(RejectedExecutionException e){clients.remove(s);s.close();}}catch(IOException e){if(!closed)close();}}},"lr-guest-listener").start();}
    private void serve(Socket s){
        try(Socket client=s){
            client.setSoTimeout(2500);
            InputStream in=client.getInputStream();ByteArrayOutputStream head=new ByteArrayOutputStream();
            int last=0;boolean end=false;
            long deadline=System.nanoTime()+TimeUnit.SECONDS.toNanos(3);
            while(head.size()<4096&&System.nanoTime()<deadline){int v=in.read();if(v<0)return;head.write(v);last=(last<<8)|v;if(last==0x0d0a0d0a){end=true;break;}}
            if(!end)return;
            String line=new String(head.toByteArray(),StandardCharsets.US_ASCII).split("\r\n",2)[0];
            String[] req=line.split(" ",-1);
            boolean valid=req.length==3&&(req[2].equals("HTTP/1.1")||req[2].equals("HTTP/1.0"));
            boolean method=valid&&(req[0].equals("GET")||req[0].equals("HEAD"));
            boolean ok=method&&req[1].equals("/");
            byte[] body = ok ? HOME : ("Page not found on Life Raft.\n\n"
                    + "Stay on the host's Wi-Fi, even if your phone says there is no internet. "
                    + "Ask the host for the guest page address and open it in your browser.")
                    .getBytes(StandardCharsets.UTF_8);
            String h="HTTP/1.1 "+(ok?"200 OK":"404 Not Found")+"\r\nContent-Type: "+(ok?"text/html; charset=utf-8":"text/plain; charset=utf-8")+"\r\nContent-Length: "+body.length+"\r\nConnection: close\r\nCache-Control: no-store\r\nContent-Security-Policy: default-src 'none'; frame-ancestors 'none'; base-uri 'none'\r\nX-Content-Type-Options: nosniff\r\n\r\n";
            OutputStream out=client.getOutputStream();out.write(h.getBytes(StandardCharsets.US_ASCII));if(!valid||!req[0].equals("HEAD"))out.write(body);out.flush();
        }catch(IOException ignored){}
    }
    @Override public void close(){closed=true;try{server.close();}catch(IOException ignored){}for(Socket s:clients){try{s.close();}catch(IOException ignored){}}clients.clear();workers.shutdownNow();}
}

