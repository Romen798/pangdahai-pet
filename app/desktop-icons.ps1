$ErrorActionPreference = 'Stop'
Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
public class DeskIcons {
  [StructLayout(LayoutKind.Sequential)] public struct POINT { public int X; public int Y; }
  [DllImport("user32.dll", CharSet=CharSet.Auto)] public static extern IntPtr FindWindow(string cls, string win);
  [DllImport("user32.dll", CharSet=CharSet.Auto)] public static extern IntPtr FindWindowEx(IntPtr parent, IntPtr child, string cls, string win);
  [DllImport("user32.dll")] public static extern IntPtr SendMessage(IntPtr hWnd, int msg, IntPtr wParam, IntPtr lParam);
  [DllImport("user32.dll")] public static extern bool ClientToScreen(IntPtr hWnd, ref POINT p);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint pid);
  [DllImport("kernel32.dll")] public static extern IntPtr OpenProcess(uint access, bool inherit, uint pid);
  [DllImport("kernel32.dll")] public static extern IntPtr VirtualAllocEx(IntPtr proc, IntPtr addr, int size, uint alloc, uint protect);
  [DllImport("kernel32.dll")] public static extern bool VirtualFreeEx(IntPtr proc, IntPtr addr, int size, uint free);
  [DllImport("kernel32.dll")] public static extern bool ReadProcessMemory(IntPtr proc, IntPtr addr, out POINT buffer, int size, IntPtr read);
  [DllImport("kernel32.dll")] public static extern bool CloseHandle(IntPtr h);

  const int LVM_GETITEMCOUNT = 0x1004;
  const int LVM_GETITEMPOSITION = 0x1010;

  static IntPtr FindDesktopList() {
    IntPtr progman = FindWindow("Progman", null);
    IntPtr def = FindWindowEx(progman, IntPtr.Zero, "SHELLDLL_DefView", null);
    if (def != IntPtr.Zero) return FindWindowEx(def, IntPtr.Zero, "SysListView32", "FolderView");
    IntPtr worker = IntPtr.Zero;
    while (true) {
      worker = FindWindowEx(IntPtr.Zero, worker, "WorkerW", null);
      if (worker == IntPtr.Zero) break;
      def = FindWindowEx(worker, IntPtr.Zero, "SHELLDLL_DefView", null);
      if (def != IntPtr.Zero) return FindWindowEx(def, IntPtr.Zero, "SysListView32", "FolderView");
    }
    return IntPtr.Zero;
  }

  public static string Dump() {
    IntPtr list = FindDesktopList();
    if (list == IntPtr.Zero) return "NO_LIST";
    int count = (int)SendMessage(list, LVM_GETITEMCOUNT, IntPtr.Zero, IntPtr.Zero);
    uint pid; GetWindowThreadProcessId(list, out pid);
    IntPtr proc = OpenProcess(0x38, false, pid);
    if (proc == IntPtr.Zero) return "NO_PROC";
    IntPtr buf = VirtualAllocEx(proc, IntPtr.Zero, 8, 0x1000 | 0x2000, 0x04);
    string result = "count=" + count + "\n";
    for (int i = 0; i < count; i++) {
      SendMessage(list, LVM_GETITEMPOSITION, (IntPtr)i, buf);
      POINT p; ReadProcessMemory(proc, buf, out p, 8, IntPtr.Zero);
      ClientToScreen(list, ref p);
      result += i + "," + p.X + "," + p.Y + "\n";
    }
    VirtualFreeEx(proc, buf, 0, 0x8000); CloseHandle(proc);
    return result;
  }
}
"@
$txt = [DeskIcons]::Dump()
$rows = foreach ($line in ($txt -split "`n")) {
  if ($line -match '^\d+,\d+,\d+$') {
    $a = $line.Split(',')
    [pscustomobject]@{ x = [int]$a[1]; y = [int]$a[2] }
  }
}
@($rows) | ConvertTo-Json -Compress
