// Reads and writes whole memory cards on Windows. card.ps1 compiles this when it
// starts, with the compiler that is part of Windows, so it sticks to C# 5.
//
// A card is handled in chunks of 4 MB. A list, which is plain text, names the
// chunks that hold something, each with its SHA-256:
//
//   Life Raft card 1
//   size 127865454592
//   signature f0eba49b
//   chunk 4194304
//   0 3c9a...
//   end
//
// Copying never changes the card. Writing erases it, and only after somebody has
// typed a word. The table of the card comes last, so a card that was only half
// written doesn't look like a good one.

using System;
using System.Collections.Generic;
using System.ComponentModel;
using System.IO;
using System.Linq;
using System.Runtime.InteropServices;
using System.Security.Cryptography;
using System.Text;
using System.Threading;
using Microsoft.Win32.SafeHandles;

namespace LifeRaft
{
    /// Something that the person at the computer should read.
    public class Trouble : Exception
    {
        public Trouble(string what) : base(what) { }
    }

    static class Win
    {
        public const uint Read = 0x80000000, Write = 0x40000000, Share = 3, Existing = 3;
        public const uint NoBuffering = 0x20000000, WriteThrough = 0x80000000;
        public const uint Lock = 0x00090018, Dismount = 0x00090020, Sparse = 0x000900C4;
        public const uint Geometry = 0x000700A0, Property = 0x002D1400, Number = 0x002D1080;
        public const uint Changed = 0x00070140, Eject = 0x002D4808;

        [DllImport("kernel32.dll", SetLastError = true, CharSet = CharSet.Unicode)]
        public static extern SafeFileHandle CreateFileW(string name, uint access, uint share, IntPtr security, uint how, uint flags, IntPtr template);
        [DllImport("kernel32.dll", SetLastError = true)]
        static extern bool DeviceIoControl(SafeFileHandle handle, uint code, byte[] input, int inputSize, byte[] output, int outputSize, out int got, IntPtr overlapped);
        [DllImport("kernel32.dll", SetLastError = true)]
        public static extern bool ReadFile(SafeFileHandle handle, IntPtr buffer, int size, out int got, IntPtr overlapped);
        [DllImport("kernel32.dll", SetLastError = true)]
        public static extern bool WriteFile(SafeFileHandle handle, IntPtr buffer, int size, out int done, IntPtr overlapped);
        [DllImport("kernel32.dll", SetLastError = true)]
        public static extern bool SetFilePointerEx(SafeFileHandle handle, long at, IntPtr now, uint from);
        [DllImport("kernel32.dll", SetLastError = true)]
        public static extern bool FlushFileBuffers(SafeFileHandle handle);
        [DllImport("kernel32.dll", SetLastError = true)]
        public static extern IntPtr VirtualAlloc(IntPtr at, UIntPtr size, uint type, uint protect);
        [DllImport("kernel32.dll")]
        public static extern uint SetThreadExecutionState(uint state);
        [DllImport("kernel32.dll", SetLastError = true, CharSet = CharSet.Unicode)]
        static extern IntPtr FindFirstVolumeW(StringBuilder name, int size);
        [DllImport("kernel32.dll", SetLastError = true, CharSet = CharSet.Unicode)]
        static extern bool FindNextVolumeW(IntPtr find, StringBuilder name, int size);
        [DllImport("kernel32.dll")]
        static extern bool FindVolumeClose(IntPtr find);

        /// The answer to a question about a device, or null.
        public static byte[] Ask(SafeFileHandle handle, uint code, byte[] input, int most)
        {
            var output = new byte[Math.Max(most, 8)];
            int got;
            if (!DeviceIoControl(handle, code, input, input == null ? 0 : input.Length, output, most, out got, IntPtr.Zero)) return null;
            return output.Take(got).ToArray();
        }

        public static string Why()
        {
            return new Win32Exception(Marshal.GetLastWin32Error()).Message;
        }

        public static IEnumerable<string> Volumes()
        {
            var name = new StringBuilder(260);
            IntPtr find = FindFirstVolumeW(name, name.Capacity);
            if (find == new IntPtr(-1)) yield break;
            do { yield return name.ToString().TrimEnd('\\'); } while (FindNextVolumeW(find, name, name.Capacity));
            FindVolumeClose(find);
        }
    }

    /// What Windows says about a disk, without opening it.
    public sealed class Found
    {
        public int Number;
        public long Size;
        public string Name;
        public bool Usb, Removable;

        /// Every disk that has something in it.
        public static List<Found> All()
        {
            var all = new List<Found>();
            for (int n = 0; n < 64; n++)
            {
                using (var h = Win.CreateFileW(@"\\.\PhysicalDrive" + n, 0, Win.Share, IntPtr.Zero, Win.Existing, 0, IntPtr.Zero))
                {
                    if (h.IsInvalid) continue;
                    byte[] about = Win.Ask(h, Win.Property, new byte[12], 1024), shape = Win.Ask(h, Win.Geometry, null, 256);
                    if (about == null || about.Length < 32 || shape == null || shape.Length < 32) continue;
                    var found = new Found { Number = n, Size = BitConverter.ToInt64(shape, 24), Removable = about[10] != 0, Usb = BitConverter.ToInt32(about, 28) == 7 };
                    found.Name = (Words(about, 12) + " " + Words(about, 16)).Trim();
                    all.Add(found);
                }
            }
            return all;
        }

        static string Words(byte[] about, int where)
        {
            int at = BitConverter.ToInt32(about, where);
            if (at <= 0 || at >= about.Length) return "";
            return new string(about.Skip(at).TakeWhile(b => b != 0).Select(b => b < 32 || b > 126 ? '?' : (char)b).ToArray()).Trim();
        }
    }

    /// A card in a reader, or a file that stands in for one.
    public sealed class Disk : IDisposable
    {
        public const int Chunk = 4 << 20;
        const int Sector = 512;
        readonly SafeFileHandle handle;
        readonly IntPtr buffer;
        readonly List<SafeFileHandle> locks = new List<SafeFileHandle>();
        readonly int number = -1;
        public readonly long Size;
        public readonly string Name;

        public Disk(Found found, bool write)
        {
            number = found.Number;
            Size = found.Size;
            Name = found.Name;
            handle = Open(@"\\.\PhysicalDrive" + number, write);
            buffer = Room();
        }

        public Disk(string file, bool write)
        {
            Size = new FileInfo(file).Length;
            Name = "a file";
            handle = Open(file, write);
            buffer = Room();
        }

        static SafeFileHandle Open(string name, bool write)
        {
            var h = Win.CreateFileW(name, Win.Read | (write ? Win.Write : 0), Win.Share, IntPtr.Zero, Win.Existing, Win.NoBuffering | Win.WriteThrough, IntPtr.Zero);
            if (h.IsInvalid) throw new Trouble("Windows doesn't let this program open the card: " + Win.Why());
            return h;
        }

        /// Memory that starts where a card reader wants it to.
        static IntPtr Room()
        {
            IntPtr room = Win.VirtualAlloc(IntPtr.Zero, new UIntPtr(Chunk), 0x3000, 4);
            if (room == IntPtr.Zero) throw new OutOfMemoryException();
            return room;
        }

        public long Chunks { get { return (Size + Chunk - 1) / Chunk; } }

        public int Length(long chunk) { return (int)Math.Min(Chunk, Size - chunk * Chunk); }

        public byte[] Read(long at, int size)
        {
            long from = at / Sector * Sector;
            int whole = (int)((at + size + Sector - 1) / Sector * Sector - from);
            if (at < 0 || size < 0 || from + whole > Size || whole > Chunk) throw new Trouble("The card says that it has something behind its end.");
            for (int tries = 0; ; tries++)
            {
                int got;
                if (Win.SetFilePointerEx(handle, from, IntPtr.Zero, 0) && Win.ReadFile(handle, buffer, whole, out got, IntPtr.Zero) && got == whole)
                {
                    var bytes = new byte[size];
                    Marshal.Copy(new IntPtr(buffer.ToInt64() + (at - from)), bytes, 0, size);
                    return bytes;
                }
                string why = Win.Why();
                if (tries == 3) throw new Trouble("The card can't be read at " + Text.Size(from) + ": " + why);
                Thread.Sleep(500);
            }
        }

        public void Write(long at, byte[] bytes)
        {
            if (at % Sector != 0 || bytes.Length % Sector != 0 || bytes.Length > Chunk || at + bytes.Length > Size) throw new Trouble("The new card's file doesn't fit this card.");
            Marshal.Copy(bytes, 0, buffer, bytes.Length);
            for (int tries = 0; ; tries++)
            {
                int done;
                if (Win.SetFilePointerEx(handle, at, IntPtr.Zero, 0) && Win.WriteFile(handle, buffer, bytes.Length, out done, IntPtr.Zero) && done == bytes.Length) return;
                string why = Win.Why();
                if (tries == 3) throw new Trouble("The card can't be written at " + Text.Size(at) + ": " + why);
                Thread.Sleep(500);
            }
        }

        public void Flush() { Win.FlushFileBuffers(handle); }

        /// Takes the card away from Windows, so nothing else writes to it.
        public void Take()
        {
            if (number < 0) return;
            foreach (string volume in Win.Volumes().ToList())
            {
                using (var look = Win.CreateFileW(volume, 0, Win.Share, IntPtr.Zero, Win.Existing, 0, IntPtr.Zero))
                {
                    if (look.IsInvalid) continue;
                    byte[] where = Win.Ask(look, Win.Number, null, 12);
                    if (where == null || where.Length < 12 || BitConverter.ToInt32(where, 0) != 7 || BitConverter.ToInt32(where, 4) != number) continue;
                }
                var h = Win.CreateFileW(volume, Win.Read | Win.Write, Win.Share, IntPtr.Zero, Win.Existing, 0, IntPtr.Zero);
                if (h.IsInvalid) throw new Trouble("Windows doesn't let go of the card: " + Win.Why());
                locks.Add(h);
                for (int tries = 0; Win.Ask(h, Win.Lock, null, 0) == null; tries++)
                {
                    string why = Win.Why();
                    if (tries == 20) throw new Trouble("Another program still uses the card. Close all windows that show drive G:, then try again. (" + why + ")");
                    Thread.Sleep(500);
                }
                if (Win.Ask(h, Win.Dismount, null, 0) == null) throw new Trouble("Windows doesn't let go of the card: " + Win.Why());
            }
        }

        /// Tells Windows that the table of the card has changed.
        public void Changed()
        {
            if (number >= 0) Win.Ask(handle, Win.Changed, null, 0);
        }

        public bool Eject()
        {
            return number >= 0 && Win.Ask(handle, Win.Eject, null, 0) != null;
        }

        public void Dispose()
        {
            handle.Dispose();
            locks.ForEach(l => l.Dispose());
        }
    }

    public static class Text
    {
        public static string Size(long bytes)
        {
            return bytes >= 1000000000 ? (bytes / 1e9).ToString("0.0") + " GB" : (bytes / 1e6).ToString("0") + " MB";
        }

        public static string Hex(byte[] bytes) { return string.Concat(bytes.Select(b => b.ToString("x2"))); }
    }

    /// The first part of a card says what else is on it.
    public sealed class Table
    {
        public struct Part { public byte Kind; public long Start, Size; }
        public readonly string Signature;
        public readonly List<Part> Parts = new List<Part>();

        public Table(byte[] first)
        {
            if (first[510] != 0x55 || first[511] != 0xAA) { Signature = ""; return; }
            Signature = BitConverter.ToUInt32(first, 440).ToString("x8");
            for (int i = 0; i < 4; i++)
            {
                int at = 446 + 16 * i;
                var part = new Part { Kind = first[at + 4], Start = BitConverter.ToUInt32(first, at + 8) * 512L, Size = BitConverter.ToUInt32(first, at + 12) * 512L };
                if (part.Kind != 0 && part.Size > 0) Parts.Add(part);
            }
        }
    }

    /// Finds the chunks that a card uses. Everything else is free space.
    public sealed class Used
    {
        public readonly bool[] Chunks;
        /// Linux had finished everything when the card was taken out.
        public bool Clean = true;
        readonly Disk disk;

        public Used(Disk disk, Table table)
        {
            this.disk = disk;
            Chunks = new bool[disk.Chunks];
            Mark(0, 1);
            foreach (var part in table.Parts)
            {
                if (part.Start + part.Size > disk.Size) throw new Trouble("The card's table doesn't fit the card.");
                if (part.Kind != 0x83 || !Linux(part.Start, part.Size)) Mark(part.Start, part.Size);
            }
            if (table.Parts.Count > 0) Mark(0, table.Parts.Min(p => p.Start));
        }

        void Mark(long at, long size)
        {
            for (long c = at / Disk.Chunk; size > 0 && c <= (at + size - 1) / Disk.Chunk; c++) Chunks[c] = true;
        }

        static bool Power(long n, long of)
        {
            while (n % of == 0) n /= of;
            return n == 1;
        }

        /// The layout is described at https://docs.kernel.org/filesystems/ext4/
        bool Linux(long start, long size)
        {
            byte[] s = disk.Read(start + 1024, 1024);
            if (BitConverter.ToUInt16(s, 0x38) != 0xEF53) return false;
            uint compatible = BitConverter.ToUInt32(s, 0x5C), incompatible = BitConverter.ToUInt32(s, 0x60), readOnly = BitConverter.ToUInt32(s, 0x64);
            // Groups of groups, clusters and other rare layouts: copy all of it.
            if ((incompatible & 0x10) != 0 || (readOnly & 0x200) != 0 || (compatible & 0x200) != 0) return false;
            bool wide = (incompatible & 0x80) != 0;
            long block = 1024L << BitConverter.ToInt32(s, 0x18), first = BitConverter.ToUInt32(s, 0x14);
            long blocks = BitConverter.ToUInt32(s, 4) | (wide ? (long)BitConverter.ToUInt32(s, 0x150) << 32 : 0);
            long perGroup = BitConverter.ToUInt32(s, 0x20), groups = (blocks - first + perGroup - 1) / perGroup;
            int entry = wide ? BitConverter.ToUInt16(s, 0xFE) : 32;
            long tables = (BitConverter.ToUInt32(s, 0x28) * (long)BitConverter.ToUInt16(s, 0x58) + block - 1) / block;
            long directory = (groups * entry + block - 1) / block, spare = BitConverter.ToUInt16(s, 0xCE);
            if (block > 65536 || blocks * block > size || entry < 32 || perGroup != block * 8) return false;
            Clean = Clean && (incompatible & 4) == 0;
            for (long g = 0; g < groups; g++)
            {
                byte[] d = disk.Read(start + (first + 1) * block + g * entry, entry);
                Func<int, long> number = at => BitConverter.ToUInt32(d, at) | (entry >= 64 ? (long)BitConverter.ToUInt32(d, at + 32) << 32 : 0);
                long map = number(0), begin = first + g * perGroup, length = Math.Min(perGroup, blocks - begin);
                if (map >= blocks || number(4) >= blocks || number(8) + tables > blocks) return false;
                Mark(start + map * block, block);
                Mark(start + number(4) * block, block);
                Mark(start + number(8) * block, tables * block);
                if (g < 2 || (readOnly & 1) == 0 || Power(g, 3) || Power(g, 5) || Power(g, 7)) Mark(start + begin * block, Math.Min(length, 1 + directory + spare) * block);
                // A group that nothing was ever put into has no map yet.
                if ((BitConverter.ToUInt16(d, 0x12) & 2) != 0) continue;
                byte[] bits = disk.Read(start + map * block, (int)block);
                for (long i = 0; i < length; i++)
                {
                    if (i % 8 == 0 && bits[i / 8] == 0) { i += 7; continue; }
                    if ((bits[i / 8] >> (int)(i % 8) & 1) != 0) Mark(start + (begin + i) * block, block);
                }
            }
            return true;
        }
    }

    /// The chunks of a card with their sums, as a text file.
    public sealed class Listing
    {
        public long Size;
        public string Signature = "";
        /// Lines for people and for the next program: "clean no", "system 20261223".
        public readonly Dictionary<string, string> More = new Dictionary<string, string>();
        public readonly List<KeyValuePair<long, string>> Chunks = new List<KeyValuePair<long, string>>();

        public static Listing Read(string file)
        {
            var list = new Listing();
            string[] lines = File.ReadAllLines(file);
            if (lines.Length < 2 || lines[0] != "Life Raft card 1" || lines[lines.Length - 1] != "end") throw new Trouble(file + " isn't complete.");
            foreach (string line in lines.Skip(1).Take(lines.Length - 2))
            {
                string[] words = line.Split(new[] { ' ' }, 2);
                long chunk;
                if (words.Length != 2) throw new Trouble(file + " has a line that means nothing: " + line);
                if (long.TryParse(words[0], out chunk)) list.Chunks.Add(new KeyValuePair<long, string>(chunk, words[1]));
                else if (words[0] == "size") list.Size = long.Parse(words[1]);
                else if (words[0] == "signature") list.Signature = words[1];
                else if (words[0] == "chunk") { if (words[1] != Disk.Chunk.ToString()) throw new Trouble(file + " has chunks of another size."); }
                else list.More[words[0]] = words[1];
            }
            for (int i = 0; i < list.Chunks.Count; i++)
            {
                if (list.Chunks[i].Value.Length != 64 || list.Chunks[i].Key < (i == 0 ? 0 : list.Chunks[i - 1].Key + 1) || list.Chunks[i].Key * Disk.Chunk >= list.Size) throw new Trouble(file + " doesn't add up.");
            }
            return list;
        }

        public void Write(string file)
        {
            var text = new StringBuilder("Life Raft card 1\n");
            text.Append("size " + Size + "\nsignature " + Signature + "\nchunk " + Disk.Chunk + "\n");
            foreach (var more in More) text.Append(more.Key + " " + more.Value + "\n");
            foreach (var chunk in Chunks) text.Append(chunk.Key + " " + chunk.Value + "\n");
            File.WriteAllText(file + ".new", text + "end\n", new UTF8Encoding(false));
            File.Delete(file);
            File.Move(file + ".new", file);
        }
    }

    /// One line that says how far it is and how long it still takes.
    sealed class Progress
    {
        readonly string what;
        readonly long all;
        readonly DateTime began = DateTime.UtcNow;
        DateTime shown;

        public Progress(string what, long all) { this.what = what; this.all = Math.Max(all, 1); }

        public void At(long done)
        {
            var now = DateTime.UtcNow;
            if (done < all && (now - shown).TotalSeconds < 0.5) return;
            shown = now;
            double took = (now - began).TotalSeconds, left = done > 0 && took > 3 ? took / done * (all - done) : -1;
            string rest = done >= all ? "done" : left < 0 ? "" : left < 90 ? "about " + Math.Ceiling(left / 10) * 10 + " seconds left" : "about " + Math.Ceiling(left / 60) + " minutes left";
            Console.Write("\r  " + (what + "  " + (100 * done / all) + "%  " + rest).PadRight(70));
            if (done >= all) Console.WriteLine();
        }
    }

    public static class Work
    {
        static void Awake(bool on) { Win.SetThreadExecutionState(on ? 0x80000001 : 0x80000000); }

        static string Sum(byte[] bytes)
        {
            using (var sha = SHA256.Create()) return Text.Hex(sha.ComputeHash(bytes));
        }

        static bool Zero(byte[] bytes)
        {
            for (int i = 0; i < bytes.Length; i++) if (bytes[i] != 0) return false;
            return true;
        }

        /// The one card in a USB reader. Never a disk of this computer.
        static Found TheCard()
        {
            var cards = Found.All().Where(d => d.Usb && d.Removable && d.Size > 0).ToList();
            if (cards.Count == 0) throw new Trouble("There is no memory card in a USB reader. Put it in, then try again.");
            if (cards.Count > 1) throw new Trouble("There is more than one memory card or USB stick: " + string.Join(", ", cards.Select(c => c.Name + " " + Text.Size(c.Size))) + ". Leave only the Raspberry Pi's card in, then try again.");
            return cards[0];
        }

        static Disk Card(string pretend, bool write)
        {
            return string.IsNullOrEmpty(pretend) ? new Disk(TheCard(), write) : new Disk(pretend, write);
        }

        /// Copies some chunks into the picture of the card, and gives their sums.
        static List<KeyValuePair<long, string>> Save(Disk disk, string image, IList<long> chunks, string what)
        {
            var sums = new List<KeyValuePair<long, string>>();
            var progress = new Progress(what, chunks.Count);
            using (var file = new FileStream(image, FileMode.OpenOrCreate, FileAccess.ReadWrite, FileShare.Read, 1 << 16))
            {
                // Free space takes no room in the file.
                if (Win.Ask(file.SafeFileHandle, Win.Sparse, null, 0) == null) throw new Trouble("The copy can't be made in this folder: " + Win.Why());
                if (file.Length != disk.Size) file.SetLength(disk.Size);
                for (int i = 0; i < chunks.Count; i++)
                {
                    byte[] bytes = disk.Read(chunks[i] * Disk.Chunk, disk.Length(chunks[i]));
                    sums.Add(new KeyValuePair<long, string>(chunks[i], Sum(bytes)));
                    if (!Zero(bytes))
                    {
                        file.Position = chunks[i] * Disk.Chunk;
                        file.Write(bytes, 0, bytes.Length);
                    }
                    progress.At(i + 1);
                }
                file.Flush(true);
            }
            var check = new Progress("Checking the copy  ", chunks.Count);
            using (var again = new Disk(image, false))
            {
                for (int i = 0; i < sums.Count; i++)
                {
                    if (Sum(again.Read(sums[i].Key * Disk.Chunk, again.Length(sums[i].Key))) != sums[i].Value) throw new Trouble("The copy isn't the same as the card. Is this computer's disk all right?");
                    check.At(i + 1);
                }
            }
            return sums;
        }

        /// Saves everything on the card as a file. Changes nothing on the card.
        public static void Copy(string folder, string pretend)
        {
            Awake(true);
            string image = Path.Combine(folder, "old-card.img"), listing = Path.Combine(folder, "old-card.txt");
            using (var disk = Card(pretend, false))
            {
                var table = new Table(disk.Read(0, 512));
                Console.WriteLine("Found a card: " + disk.Name + ", " + Text.Size(disk.Size) + ", with " + table.Parts.Count + " parts.");
                if (table.Parts.Count != 2 || table.Parts[1].Kind != 0x83) throw new Trouble("This isn't the card of a Raspberry Pi with its old system. Nothing was copied.");
                if (File.Exists(listing) && Listing.Read(listing).Signature == table.Signature) throw new Trouble("This card was already copied, to " + image + ". Nothing is left to do.");
                var used = new Used(disk, table);
                var chunks = Enumerable.Range(0, used.Chunks.Length).Where(c => used.Chunks[c]).Select(c => (long)c).ToList();
                long needed = chunks.Count * (long)Disk.Chunk;
                Console.WriteLine(Text.Size(needed) + " of it is in use. That goes to " + image + ".");
                if (new DriveInfo(Path.GetPathRoot(Path.GetFullPath(folder))).AvailableFreeSpace < needed + 20000000000) throw new Trouble("This computer doesn't have enough free space for the copy.");
                File.Delete(image);
                var list = new Listing { Size = disk.Size, Signature = table.Signature };
                list.More["clean"] = used.Clean ? "yes" : "no";
                list.Chunks.AddRange(Save(disk, image, chunks, "Copying the card   "));
                list.Write(listing);
            }
            Console.WriteLine("The copy is complete. The card hasn't changed.");
        }

        /// Erases the card and puts the new system on it.
        public static void Write(string folder, string pretend, string word)
        {
            Awake(true);
            string data = Path.Combine(folder, "new-card.data"), old = Path.Combine(folder, "old-card.txt");
            if (!File.Exists(Path.Combine(folder, "new-card.txt"))) throw new Trouble("The new card isn't ready yet.");
            var list = Listing.Read(Path.Combine(folder, "new-card.txt"));
            var starts = new List<long>();
            using (var file = new FileStream(data, FileMode.Open, FileAccess.Read, FileShare.Read, 1 << 16))
            using (var disk = Card(pretend, true))
            {
                byte[] first = disk.Read(0, 512);
                var table = new Table(first);
                Console.WriteLine("Found a card: " + disk.Name + ", " + Text.Size(disk.Size) + ".");
                if (disk.Size != list.Size) throw new Trouble("The new system was made for a card of " + list.Size + " bytes, and this one has " + disk.Size + ". Nothing was changed.");
                bool again = table.Signature == list.Signature, blank = Zero(first);
                Listing copy = File.Exists(old) ? Listing.Read(old) : null;
                if (!again && !blank && (copy == null || copy.Signature != table.Signature || copy.Size != disk.Size)) throw new Trouble("There is no copy of this card yet. Run \"1 Copy the old card\" first. Nothing was changed.");
                if (!again && !blank && !copy.More.ContainsKey("checked")) throw new Trouble("The copy of the old card hasn't been checked yet. Nothing was changed.");

                var pack = new Progress("Checking the new system", list.Chunks.Count);
                long at = 0;
                for (int i = 0; i < list.Chunks.Count; i++)
                {
                    starts.Add(at);
                    if (Sum(Piece(file, at, disk.Length(list.Chunks[i].Key))) != list.Chunks[i].Value) throw new Trouble("The file with the new system is damaged. Nothing was changed.");
                    at += disk.Length(list.Chunks[i].Key);
                    pack.At(i + 1);
                }
                if (list.Chunks.Count == 0 || list.Chunks[0].Key != 0) throw new Trouble("The new system has no beginning. Nothing was changed.");

                if (!again && !blank && copy.More.ContainsKey("missing"))
                {
                    // Written in the last moments before the power went. The check of the copy found them.
                    var more = copy.More["missing"].Split(' ').Select(long.Parse).ToList();
                    var sums = Save(disk, Path.Combine(folder, "old-card.img"), more, "Copying a last bit ");
                    var all = copy.Chunks.Where(c => !more.Contains(c.Key)).Concat(sums).OrderBy(c => c.Key).ToList();
                    copy.Chunks.Clear();
                    copy.Chunks.AddRange(all);
                    copy.More.Remove("missing");
                    copy.Write(old);
                }

                Console.WriteLine();
                Console.WriteLine(again ? "This card already has Life Raft 2 on it. Writing it again erases everything that was saved on the card since then."
                    : blank ? "This card was only half written, or is empty." : "This ERASES the card. Everything that was on it is in " + Path.Combine(folder, "old-card.img") + ".");
                Asked(word);
                Put(disk, list, i => Piece(file, starts[i], disk.Length(list.Chunks[i].Key)));
                File.WriteAllText(Path.Combine(folder, "written.txt"), DateTime.Now.ToString("yyyy-MM-dd HH:mm") + "\n");
            }
        }

        /// Makes a card for a Life Raft that belongs to somebody else. The card can be any that is large enough.
        public static void Fresh(string folder, string pretend, string word)
        {
            Awake(true);
            if (!File.Exists(Path.Combine(folder, "new-card.txt"))) throw new Trouble("The files for the card aren't in this folder. Unpack the whole folder first.");
            var list = Listing.Read(Path.Combine(folder, "new-card.txt"));
            var starts = new List<long>();
            using (var file = new FileStream(Path.Combine(folder, "new-card.data"), FileMode.Open, FileAccess.Read, FileShare.Read, 1 << 16))
            using (var disk = Card(pretend, true))
            {
                Console.WriteLine("Found a card: " + disk.Name + ", " + Text.Size(disk.Size) + ".");
                if (disk.Size < list.Size) throw new Trouble("This card is too small. It needs " + Text.Size(list.Size) + ". Nothing was changed.");
                if (disk.Size > 1100000000000) throw new Trouble("This is larger than any memory card for a Raspberry Pi, so it may be a disk with your files. Nothing was changed.");
                if (list.Size % Disk.Chunk != 0 || list.Chunks.Count == 0 || list.Chunks[0].Key != 0 || list.Chunks.Any(c => (c.Key + 1) * Disk.Chunk > list.Size)) throw new Trouble("The file with the new system is damaged. Nothing was changed.");
                var pack = new Progress("Checking the files  ", list.Chunks.Count);
                for (int i = 0; i < list.Chunks.Count; i++)
                {
                    starts.Add((long)i * Disk.Chunk);
                    if (Sum(Piece(file, starts[i], Disk.Chunk)) != list.Chunks[i].Value) throw new Trouble("The file with the new system is damaged. Nothing was changed.");
                    pack.At(i + 1);
                }
                Console.WriteLine();
                Console.WriteLine("This ERASES everything on the card " + disk.Name + ", " + Text.Size(disk.Size) + ". It can't be brought back.");
                if (new Table(disk.Read(0, 512)).Signature == list.Signature) Console.WriteLine("The card already has this Life Raft on it. What was saved on it since then goes too.");
                Asked(word);
                Put(disk, list, i => Piece(file, starts[i], Disk.Chunk));
            }
        }

        /// Puts the old system back on the card, from its copy.
        public static void Back(string folder, string pretend, string word)
        {
            Awake(true);
            string image = Path.Combine(folder, "old-card.img"), listing = Path.Combine(folder, "old-card.txt"), fresh = Path.Combine(folder, "new-card.txt");
            if (!File.Exists(listing) || !File.Exists(image)) throw new Trouble("There is no copy of the old card in " + folder + ".");
            var list = Listing.Read(listing);
            using (var file = new FileStream(image, FileMode.Open, FileAccess.Read, FileShare.Read, 1 << 16))
            using (var disk = Card(pretend, true))
            {
                byte[] first = disk.Read(0, 512);
                var table = new Table(first);
                Console.WriteLine("Found a card: " + disk.Name + ", " + Text.Size(disk.Size) + ".");
                if (disk.Size != list.Size) throw new Trouble("The old card had " + list.Size + " bytes, and this one has " + disk.Size + ". Nothing was changed.");
                bool same = table.Signature == list.Signature, ours = File.Exists(fresh) && Listing.Read(fresh).Signature == table.Signature;
                if (!same && !ours && !Zero(first)) throw new Trouble("This is neither the card with Life Raft 2 nor the old one. Nothing was changed.");
                Func<int, byte[]> piece = i => Piece(file, list.Chunks[i].Key * Disk.Chunk, disk.Length(list.Chunks[i].Key));
                var copy = new Progress("Checking the copy  ", list.Chunks.Count);
                for (int i = 0; i < list.Chunks.Count; i++)
                {
                    if (Sum(piece(i)) != list.Chunks[i].Value) throw new Trouble("The copy of the old card is damaged. Nothing was changed.");
                    copy.At(i + 1);
                }
                if (list.Chunks.Count == 0 || list.Chunks[0].Key != 0) throw new Trouble("The copy of the old card has no beginning. Nothing was changed.");
                Console.WriteLine();
                Console.WriteLine(same ? "This card already has the old system on it. Writing it again undoes everything that has changed since the copy."
                    : ours ? "This ERASES Life Raft 2 from the card, with everything that was saved on the hub since then: settings, notices, messages and your own files. To keep them, save a backup on the dashboard first, under Hub."
                    : "This card was only half written, or is empty.");
                Asked(word);
                Put(disk, list, piece);
            }
        }

        /// Goes on only after somebody has typed the word.
        static void Asked(string word)
        {
            Console.Write("Type " + word + " and press Enter to go on: ");
            if ((Console.ReadLine() ?? "").Trim().ToUpperInvariant() != word) throw new Trouble("Nothing was changed.");
            Console.WriteLine();
        }

        /// Writes all chunks of a list to a card, and compares them afterwards.
        static void Put(Disk disk, Listing list, Func<int, byte[]> piece)
        {
            Console.WriteLine("If Windows asks whether it should format the card, choose Cancel.");
            disk.Take();
            disk.Write(0, new byte[Disk.Chunk]);
            disk.Changed();
            var write = new Progress("Writing the card   ", list.Chunks.Count);
            for (int i = 1; i < list.Chunks.Count; i++)
            {
                disk.Write(list.Chunks[i].Key * Disk.Chunk, piece(i));
                write.At(i);
            }
            disk.Flush();
            write.At(list.Chunks.Count);
            var check = new Progress("Checking the card  ", list.Chunks.Count);
            for (int i = 1; i <= list.Chunks.Count; i++)
            {
                // The table comes last.
                int n = i % list.Chunks.Count;
                if (n == 0) disk.Write(0, piece(0));
                for (int tries = 0; Sum(disk.Read(list.Chunks[n].Key * Disk.Chunk, disk.Length(list.Chunks[n].Key))) != list.Chunks[n].Value; tries++)
                {
                    if (tries == 2) throw new Trouble("The card doesn't keep what is written to it. It is worn out or broken, so please use another one.");
                    disk.Write(list.Chunks[n].Key * Disk.Chunk, piece(n));
                }
                check.At(i);
            }
            disk.Flush();
            bool out_ = disk.Eject();
            Console.WriteLine();
            Console.WriteLine("The card is ready. " + (out_ ? "Take it out now." : "Choose \"Eject\" for it in Windows, then take it out."));
        }

        static byte[] Piece(FileStream file, long at, int size)
        {
            var bytes = new byte[size];
            file.Position = at;
            for (int got = 0; got < size;)
            {
                int now = file.Read(bytes, got, size - got);
                if (now == 0) throw new Trouble(Path.GetFileName(file.Name) + " is too short.");
                got += now;
            }
            return bytes;
        }

        /// What the reader holds, as far as Windows tells everybody.
        public static void Look()
        {
            foreach (var d in Found.All()) Console.WriteLine(d.Number + "  " + d.Name + "  " + d.Size + "  " + (d.Usb ? "USB" : "inside") + (d.Removable ? ", removable" : ""));
            Console.WriteLine("The card: disk " + TheCard().Number);
        }
    }
}
