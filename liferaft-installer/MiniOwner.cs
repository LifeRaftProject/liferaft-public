using System;
using System.IO.Ports;
using System.Web.Script.Serialization;
using System.Text.RegularExpressions;
using System.Diagnostics;
using System.Collections.Generic;

class MiniOwner {
    static readonly JavaScriptSerializer json = new JavaScriptSerializer { MaxJsonLength=2048 };
    static bool crash;
    static Dictionary<string,object> Parse(string line,string expected) {
        if(!line.StartsWith("LIFERAFT {",StringComparison.Ordinal) || line.Length>2048) return null;
        try {
            var reply=json.Deserialize<Dictionary<string,object>>(line.Substring(9));
            return reply.ContainsKey("type") && Object.Equals(reply["type"],expected) ? reply : null;
        } catch(Exception) {return null;}
    }
    static Dictionary<string,object> Ask(SerialPort port,string command,string expected,int tries) {
        for(int i=0;i<tries;i++) {
            port.WriteLine("LIFERAFT? "+command);
            var timer=Stopwatch.StartNew();
            while(timer.ElapsedMilliseconds<2500) {
                string line;
                try {line=port.ReadLine().Trim();} catch(TimeoutException) {continue;}
                if(line.Contains("Guru Meditation") || line.Contains("abort()") || line.Contains("Backtrace:") || line.Contains("Brownout")) crash=true;
                var reply=Parse(line,expected);
                if(reply!=null) return reply;
            }
        }
        return null;
    }
    static bool Valid(string field) {
        return !String.IsNullOrEmpty(field) && field.Length<=64 && !Regex.IsMatch(field,@"[\x00-\x1f\x7f]");
    }
    static int Main(string[] args) {
        if(args.Length==1 && args[0]=="--self-test") {
            var example=Parse("LIFERAFT {\"type\":\"hello\",\"board\":\"esp32-classic-4mb\",\"protocol\":1}","hello");
            if(example==null || !Object.Equals(example["protocol"],1) || Parse("LIFERAFT {bad","hello")!=null ||
              Parse("LIFERAFT {\"type\":\"ok\"}","hello")!=null || Valid("test\n") || !Valid("example"))return 1;
            Console.WriteLine("Offline owner reply checks passed."); return 0;
        }
        if(Console.IsOutputRedirected) {Console.Error.WriteLine("Use a private console.");return 1;}
        string name;
        if(args.Length==1) name=args[0];
        else {
            Console.Write("Private screen only. USB may restart the board. Enter port (example COM4): ");
            name=(Console.ReadLine()??"").Trim().ToUpperInvariant();
        }
        if(!Regex.IsMatch(name,@"\ACOM[1-9]\d{0,3}\z")){Console.WriteLine("Invalid port.");return 1;}
        try {
            using(var port=new SerialPort(name,115200)) {
                port.ReadTimeout=350;port.WriteTimeout=1000;
                port.Open();
                Console.WriteLine("Checking Mini startup on "+name+"...");
                var info=Ask(port,"hello","hello",6);
                if(info==null) {
                    Console.WriteLine(crash?"Board reported a startup fault. Keep the backup.":"No Mini startup reply. Check USB, press EN once and retry.");
                    return 1;
                }
                if(!Object.Equals(info["board"],"esp32-classic-4mb") || !Object.Equals(info["protocol"],1)) {
                    Console.WriteLine("Unexpected board or protocol. Stopping.");return 1;
                }
                Console.WriteLine("Life Raft Mini classic responded.");
                if(!Object.Equals(info["network"],"owner")) Ask(port,"open-owner-network","ok",1);
                var wifi=Ask(port,"owner-network","owner-network",6);
                if(wifi==null || !Valid(wifi["ssid"] as string) || !Valid(wifi["password"] as string)){
                    Console.WriteLine("Owner Wi-Fi unavailable. Check boot status.");return 1;
                }
                Console.WriteLine("Keep these details private. Join this Wi-Fi on your phone.");
                Console.WriteLine("Wi-Fi: "+wifi["ssid"]);
                Console.WriteLine("Password: "+wifi["password"]);
                Console.WriteLine("Open http://"+((info.ContainsKey("address")?info["address"] as string:null)??"192.168.50.1")+"/ on your phone. Close this window afterwards.");
                return 0;
            }
        } catch(UnauthorizedAccessException) {Console.WriteLine("Port unavailable. Close other serial apps and retry.");}
          catch(Exception e) {Console.WriteLine("USB check failed: "+e.GetType().Name+". Check the port and cable.");}
        return 1;
    }
}
