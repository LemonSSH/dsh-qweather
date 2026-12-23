param([Parameter(Mandatory = $true)][string]$Action, [string]$Target = '')
$ErrorActionPreference = 'Stop'
if (-not $Target) { exit 2 }
Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
using System.Text;
public class DshQwVault {
  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
  private struct C {
    public int Flags; public int Type;
    public string TargetName; public string Comment;
    public long LastWritten;
    public int BlobSize; public IntPtr Blob;
    public int Persist;
    public int AttributeCount; public IntPtr Attributes;
    public string TargetAlias; public string UserName;
  }
  [DllImport("advapi32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
  private static extern bool CredWrite(ref C credential, int flags);
  [DllImport("advapi32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
  private static extern bool CredRead(string target, int type, int flags, out IntPtr credential);
  [DllImport("advapi32.dll")]
  private static extern void CredFree(IntPtr credential);
  [DllImport("advapi32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
  private static extern bool CredDelete(string target, int type, int flags);
  public static bool Write(string target, string value) {
    C c = new C();
    c.Type = 1; c.Flags = 0;
    c.TargetName = target; c.Comment = null;
    c.LastWritten = 0;
    byte[] blob = Encoding.Unicode.GetBytes(value);
    c.BlobSize = blob.Length;
    c.Blob = Marshal.AllocHGlobal(blob.Length);
    c.Persist = 3;
    c.AttributeCount = 0; c.Attributes = IntPtr.Zero;
    c.TargetAlias = null; c.UserName = "dsh-qweather";
    try { Marshal.Copy(blob, 0, c.Blob, blob.Length); return CredWrite(ref c, 0); }
    finally { Marshal.FreeHGlobal(c.Blob); }
  }
  public static string Read(string target) {
    IntPtr ptr = IntPtr.Zero;
    if (!CredRead(target, 1, 0, out ptr)) return null;
    try {
      C c = (C)Marshal.PtrToStructure(ptr, typeof(C));
      if (c.Blob == IntPtr.Zero || c.BlobSize <= 0) return "";
      byte[] blob = new byte[c.BlobSize];
      Marshal.Copy(c.Blob, blob, 0, c.BlobSize);
      return Encoding.Unicode.GetString(blob);
    } finally { CredFree(ptr); }
  }
  public static bool Delete(string target) { return CredDelete(target, 1, 0); }
}
"@
if ($Action -eq 'read') {
  $value = [DshQwVault]::Read($Target)
  if ($null -eq $value) { exit 1 }
  [Console]::Out.Write($value)
  exit 0
}
if ($Action -eq 'write') {
  $value = $env:DSH_QW_V
  if ([string]::IsNullOrEmpty($value)) { exit 2 }
  if (-not [DshQwVault]::Write($Target, $value)) { exit 3 }
  exit 0
}
if ($Action -eq 'delete') {
  [void][DshQwVault]::Delete($Target)
  exit 0
}
exit 2
