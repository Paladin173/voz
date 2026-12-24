param([string]$Selected, [ValidateSet('Inspect','Mute','Unmute')][string]$Action='Inspect')
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
namespace VozAudio {
 [ComImport, Guid("BCDE0395-E52F-467C-8E3D-C4579291692E")] class Enumerator {}
 [ComImport, Guid("A95664D2-9614-4F35-A746-DE8DB63617E6"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
 interface IEnumerator {
  void EnumAudioEndpoints(int flow, uint mask, out ICollection devices);
  void GetDefaultAudioEndpoint(int flow, int role, out IDevice device);
 }
 [ComImport, Guid("0BD7A1BE-7A1A-44DB-8397-CC5392387B5E"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
 interface ICollection { void GetCount(out uint count); void Item(uint index, out IDevice device); }
 [ComImport, Guid("D666063F-1587-4E43-81F1-B948E807363F"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
 interface IDevice {
  void Activate(ref Guid iid, uint context, IntPtr parameters, [MarshalAs(UnmanagedType.IUnknown)] out object instance);
  void OpenPropertyStore(uint access, out IStore store);
  void GetId([MarshalAs(UnmanagedType.LPWStr)] out string id);
  void GetState(out uint state);
 }
 [StructLayout(LayoutKind.Sequential)] struct PropertyKey { public Guid format; public uint id; }
 [StructLayout(LayoutKind.Explicit, Size=24)] struct Variant {
  [FieldOffset(0)] public ushort type;
  [FieldOffset(8)] public IntPtr pointer;
 }
 [ComImport, Guid("886D8EEB-8CF2-4446-8D02-CDBA1DBDCF99"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
 interface IStore { void GetCount(out uint count); void GetAt(uint index, out PropertyKey key); void GetValue(ref PropertyKey key, out Variant value); }
 [ComImport, Guid("5CDF2C82-841E-4546-9722-0CF74078229A"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
 interface IVolume {
  void RegisterControlChangeNotify(IntPtr callback); void UnregisterControlChangeNotify(IntPtr callback); void GetChannelCount(out uint count);
  void SetMasterVolumeLevel(float value, Guid context); void SetMasterVolumeLevelScalar(float value, Guid context);
  void GetMasterVolumeLevel(out float value); void GetMasterVolumeLevelScalar(out float value);
  void SetChannelVolumeLevel(uint channel, float value, Guid context); void SetChannelVolumeLevelScalar(uint channel, float value, Guid context);
  void GetChannelVolumeLevel(uint channel, out float value); void GetChannelVolumeLevelScalar(uint channel, out float value);
  void SetMute([MarshalAs(UnmanagedType.Bool)] bool mute, Guid context); void GetMute([MarshalAs(UnmanagedType.Bool)] out bool mute);
 }
 [ComImport, Guid("C02216F6-8C67-4B5B-9D00-D008E73E0064"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
 interface IMeter { void GetPeakValue(out float peak); }
 public sealed class Input : IDisposable {
  [DllImport("ole32.dll")] static extern int PropVariantClear(ref Variant value);
  IVolume volume; IMeter meter;
  public string Name { get; private set; }
  static string DeviceName(IDevice device) {
   IStore store; device.OpenPropertyStore(0, out store);
   try {
    var key=new PropertyKey { format=new Guid("A45C254E-DF1C-4EFD-8020-67D146A850E0"), id=14 };
    Variant value; store.GetValue(ref key, out value);
    try { if(value.type!=31) throw new InvalidOperationException("Microphone name is unavailable."); return Marshal.PtrToStringUni(value.pointer); }
    finally { PropVariantClear(ref value); }
   } finally { Marshal.ReleaseComObject(store); }
  }
  public Input(string selected) {
   var enumerator=(IEnumerator)new Enumerator(); IDevice device=null;
   try {
    if(String.IsNullOrEmpty(selected) || selected=="default") enumerator.GetDefaultAudioEndpoint(1,1,out device);
    else {
     ICollection devices; enumerator.EnumAudioEndpoints(1,1,out devices);
     try {
      uint count; devices.GetCount(out count);
      for(uint i=0;i<count;i++) {
       IDevice candidate; devices.Item(i,out candidate);
       string name;
       try { name=DeviceName(candidate); } catch { Marshal.ReleaseComObject(candidate); throw; }
       if(name==selected || (name.Length>31 && name.Substring(0,31)==selected)) {
        if(device!=null) { Marshal.ReleaseComObject(candidate); throw new InvalidOperationException("Microphone name is ambiguous. Select a uniquely named input."); }
        device=candidate;
       } else Marshal.ReleaseComObject(candidate);
      }
     } finally { Marshal.ReleaseComObject(devices); }
     if(device==null) throw new InvalidOperationException("Selected microphone is not connected: "+selected);
    }
    Name=DeviceName(device);
    Guid iid=new Guid("5CDF2C82-841E-4546-9722-0CF74078229A"); object instance;
    device.Activate(ref iid,23,IntPtr.Zero,out instance); volume=(IVolume)instance;
    iid=new Guid("C02216F6-8C67-4B5B-9D00-D008E73E0064");
    device.Activate(ref iid,23,IntPtr.Zero,out instance); meter=(IMeter)instance;
   } catch { Dispose(); throw; }
   finally { if(device!=null) Marshal.ReleaseComObject(device); Marshal.ReleaseComObject(enumerator); }
  }
  public bool Muted { get { bool value; volume.GetMute(out value); return value; } }
  public float Level { get { float value; volume.GetMasterVolumeLevelScalar(out value); return value; } }
  public float Peak { get { float value; meter.GetPeakValue(out value); return value; } }
  public void SetMuted(bool muted) { volume.SetMute(muted,Guid.Empty); if(Muted!=muted) throw new InvalidOperationException("Windows did not apply the microphone mute setting."); }
  public void Dispose() {
   if(volume!=null) { Marshal.ReleaseComObject(volume); volume=null; }
   if(meter!=null) { Marshal.ReleaseComObject(meter); meter=null; }
  }
 }
}
'@
if ($PSBoundParameters.ContainsKey('Selected')) {
 $ErrorActionPreference='Stop'
 $inputDevice=New-Object VozAudio.Input($Selected)
 try {
  if($Action -ne 'Inspect'){$inputDevice.SetMuted($Action -eq 'Mute')}
  @{name=$inputDevice.Name;muted=$inputDevice.Muted;level=$inputDevice.Level}|ConvertTo-Json -Compress
 } finally {$inputDevice.Dispose()}
}
