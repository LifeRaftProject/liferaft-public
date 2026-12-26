// Small USB helper for the installer. It lists ports and asks a Life Raft Mini one question. It can't change anything on a board.
//   Serial.exe list                          {"ports":[{"port":"COM4","name":"...","usb":"10C4:EA60"}]}
//   Serial.exe ask COM4 hello hello 6        the Mini's answer, or {"type":"none","fault":false}
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO.Ports;
using System.Management;
using System.Text;
using System.Text.RegularExpressions;
using System.Web.Script.Serialization;

class Serial {
    static readonly JavaScriptSerializer json = new JavaScriptSerializer { MaxJsonLength = 65536 };
    static void Say(object o) { Console.WriteLine(json.Serialize(o)); }
    static int List() {
        var names = new Dictionary<string, string[]>();
        try {
            foreach (ManagementObject d in new ManagementObjectSearcher("SELECT Name, PNPDeviceID FROM Win32_PnPEntity WHERE Name LIKE '%(COM%'").Get()) {
                string name = (d["Name"] as string) ?? "", id = (d["PNPDeviceID"] as string) ?? "";
                var com = Regex.Match(name, @"\((COM[1-9]\d{0,3})\)"); var usb = Regex.Match(id, @"VID_([0-9A-F]{4})&PID_([0-9A-F]{4})", RegexOptions.IgnoreCase);
                if (com.Success) names[com.Groups[1].Value] = new[] { name.Replace(com.Value, "").Trim(), usb.Success ? (usb.Groups[1].Value + ":" + usb.Groups[2].Value).ToUpperInvariant() : null };
            }
        } catch (Exception) { }
        var list = new List<object>();
        foreach (string p in new SortedSet<string>(SerialPort.GetPortNames())) {
            if (!Regex.IsMatch(p, @"\ACOM[1-9]\d{0,3}\z")) continue;
            string[] n; names.TryGetValue(p, out n);
            list.Add(new Dictionary<string, object> { { "port", p }, { "name", n == null ? null : n[0] }, { "usb", n == null ? null : n[1] } });
        }
        Say(new Dictionary<string, object> { { "ports", list } });
        return 0;
    }
    static Dictionary<string, object> Read(string line, string expected) {
        if (!line.StartsWith("LIFERAFT {", StringComparison.Ordinal) || line.Length > 2048) return null;
        try {
            var reply = json.Deserialize<Dictionary<string, object>>(line.Substring(9));
            return reply.ContainsKey("type") && Object.Equals(reply["type"], expected) ? reply : null;
        } catch (Exception) { return null; }
    }
    static int Ask(string name, string command, string expected, int tries) {
        bool fault = false;
        using (var port = new SerialPort(name, 115200)) {
            port.ReadTimeout = 350; port.WriteTimeout = 1000; port.DtrEnable = false; port.RtsEnable = false;
            port.Open();
            for (int i = 0; i < tries; i++) {
                port.WriteLine("LIFERAFT? " + command);
                var timer = Stopwatch.StartNew();
                while (timer.ElapsedMilliseconds < 2500) {
                    string line;
                    try { line = port.ReadLine().Trim(); } catch (TimeoutException) { continue; }
                    if (line.Contains("Guru Meditation") || line.Contains("abort()") || line.Contains("Backtrace:") || line.Contains("Brownout")) fault = true;
                    var reply = Read(line, expected);
                    if (reply != null) { Say(reply); return 0; }
                }
            }
        }
        Say(new Dictionary<string, object> { { "type", "none" }, { "fault", fault } });
        return 0;
    }
    static int Main(string[] a) {
        Console.OutputEncoding = new UTF8Encoding(false);
        try {
            if (a.Length == 1 && a[0] == "list") return List();
            int tries;
            if (a.Length == 5 && a[0] == "ask" && Regex.IsMatch(a[1], @"\ACOM[1-9]\d{0,3}\z") && Regex.IsMatch(a[2], @"\A(hello|owner-network|open-owner-network)\z") && Int32.TryParse(a[4], out tries) && tries > 0 && tries < 20)
                return Ask(a[1], a[2], a[3], tries);
            return 2;
        } catch (UnauthorizedAccessException) { Say(new Dictionary<string, object> { { "type", "busy" } }); return 0; }
          catch (System.IO.IOException) { Say(new Dictionary<string, object> { { "type", "gone" } }); return 0; }
    }
}
