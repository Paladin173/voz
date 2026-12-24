param([string]$AppPath,[switch]$CheckOnly)
$ErrorActionPreference = 'Stop'
Add-Type -TypeDefinition @'
using System;
using System.ComponentModel;
using System.Runtime.InteropServices;
using System.Text;
namespace VozShutdown {
 public sealed class Job : IDisposable {
  IntPtr handle;
  [StructLayout(LayoutKind.Sequential)] struct BasicLimits { public long ProcessTime,JobTime;public uint Flags;public UIntPtr MinimumWorkingSet,MaximumWorkingSet;public uint ActiveProcesses;public UIntPtr Affinity;public uint Priority,Scheduling; }
  [StructLayout(LayoutKind.Sequential)] struct IoCounters { public ulong ReadOperations,WriteOperations,OtherOperations,ReadBytes,WriteBytes,OtherBytes; }
  [StructLayout(LayoutKind.Sequential)] struct Limits { public BasicLimits Basic;public IoCounters Io;public UIntPtr ProcessMemory,JobMemory,PeakProcessMemory,PeakJobMemory; }
  [DllImport("kernel32.dll",CharSet=CharSet.Unicode,SetLastError=true)] static extern IntPtr CreateJobObject(IntPtr attributes,string name);
  [DllImport("kernel32.dll",SetLastError=true)] static extern bool SetInformationJobObject(IntPtr job,int info,ref Limits limits,int size);
  [DllImport("kernel32.dll",SetLastError=true)] static extern bool AssignProcessToJobObject(IntPtr job,IntPtr process);
  [DllImport("kernel32.dll",SetLastError=true)] static extern bool IsProcessInJob(IntPtr process,IntPtr job,out bool belongs);
  [DllImport("kernel32.dll",SetLastError=true)] static extern bool TerminateJobObject(IntPtr job,int code);
  [DllImport("kernel32.dll")] static extern uint WaitForSingleObject(IntPtr handle,uint milliseconds);
  [DllImport("kernel32.dll")] static extern bool CloseHandle(IntPtr handle);
  public Job(){handle=CreateJobObject(IntPtr.Zero,null);if(handle==IntPtr.Zero)throw new Win32Exception(Marshal.GetLastWin32Error());}
  internal bool Assign(IntPtr process){
   if(WaitForSingleObject(process,0)==0)return false;
   bool belongs;if(!IsProcessInJob(process,handle,out belongs))throw new Win32Exception(Marshal.GetLastWin32Error());
   if(!belongs&&!AssignProcessToJobObject(handle,process)){
    int error=Marshal.GetLastWin32Error();if(WaitForSingleObject(process,0)==0)return false;
    bool existing;if(!IsProcessInJob(process,IntPtr.Zero,out existing))throw new Win32Exception(Marshal.GetLastWin32Error());
    if(error==5&&existing)return false;
    throw new Win32Exception(error);
   }
   return true;
  }
  public void Terminate(){
   Limits limits=new Limits();limits.Basic.Flags=0x2000;
   if(!SetInformationJobObject(handle,9,ref limits,Marshal.SizeOf(typeof(Limits))))throw new Win32Exception(Marshal.GetLastWin32Error());
   if(!TerminateJobObject(handle,0))throw new Win32Exception(Marshal.GetLastWin32Error());
  }
  public void Dispose(){if(handle!=IntPtr.Zero){CloseHandle(handle);handle=IntPtr.Zero;}}
 }
 public sealed class ProcessHandle : IDisposable {
  IntPtr handle;
  [DllImport("kernel32.dll",SetLastError=true)] static extern IntPtr OpenProcess(int access,bool inherit,int pid);
  [DllImport("kernel32.dll",SetLastError=true)] static extern bool CloseHandle(IntPtr handle);
  [DllImport("kernel32.dll",SetLastError=true)] static extern bool GetProcessTimes(IntPtr handle,out long creation,out long exit,out long kernel,out long user);
  [DllImport("kernel32.dll",CharSet=CharSet.Unicode,SetLastError=true)] static extern bool QueryFullProcessImageName(IntPtr handle,int flags,StringBuilder name,ref int length);
  [DllImport("kernel32.dll",SetLastError=true)] static extern bool TerminateProcess(IntPtr handle,int code);
  [DllImport("kernel32.dll",SetLastError=true)] static extern uint WaitForSingleObject(IntPtr handle,uint milliseconds);
  ProcessHandle(IntPtr h){handle=h;}
  public static ProcessHandle Open(int pid,long expectedTicks,string expectedPath){
   IntPtr h=OpenProcess(0x00101101,false,pid);
   if(h==IntPtr.Zero){int error=Marshal.GetLastWin32Error();if(error==87)return null;throw new Win32Exception(error);}
   try{
    long creation,exit,kernel,user;
    if(!GetProcessTimes(h,out creation,out exit,out kernel,out user))throw new Win32Exception(Marshal.GetLastWin32Error());
    int length=32768;StringBuilder path=new StringBuilder(length);
    if(!QueryFullProcessImageName(h,0,path,ref length))throw new Win32Exception(Marshal.GetLastWin32Error());
    if(DateTime.FromFileTimeUtc(creation).Ticks/10!=expectedTicks/10||!String.Equals(path.ToString(),expectedPath,StringComparison.OrdinalIgnoreCase))return null;
    ProcessHandle result=new ProcessHandle(h);h=IntPtr.Zero;return result;
   }finally{if(h!=IntPtr.Zero)CloseHandle(h);}
  }
  public bool Assign(Job job){return job.Assign(handle);}
  public void Terminate(){
   if(WaitForSingleObject(handle,0)==0)return;
   if(!TerminateProcess(handle,0)){
    int error=Marshal.GetLastWin32Error();if(WaitForSingleObject(handle,2000)!=0)throw new Win32Exception(error);
   }
   WaitForExit();
  }
  public void WaitForExit(){
   uint wait=WaitForSingleObject(handle,2000);
   if(wait==258)throw new TimeoutException("Windows did not finish closing a Voz process.");
   if(wait!=0)throw new Win32Exception(Marshal.GetLastWin32Error());
  }
  public void Dispose(){if(handle!=IntPtr.Zero){CloseHandle(handle);handle=IntPtr.Zero;}}
 }
}
'@

function Get-VozProcesses([string]$Path) {
    $found = @(Get-CimInstance Win32_Process -Filter "Name = 'Voz.exe'" -ErrorAction Stop)
    if ($found | Where-Object { -not $_.ExecutablePath }) {
        throw 'Windows denied access to a Voz process path. Close that instance before continuing.'
    }
    @($found | Where-Object { $_.ExecutablePath -ieq $Path })
}

function Stop-VozTree($Target) {
    $root = [VozShutdown.ProcessHandle]::Open($Target.ProcessId,$Target.CreationDate.ToUniversalTime().Ticks,$Target.ExecutablePath)
    if (-not $root) { return }
    $handles = New-Object 'Collections.Generic.List[VozShutdown.ProcessHandle]'
    $handles.Add($root)
    $seen = @{};$seen[$Target.ProcessId] = $true
    $queue = New-Object Collections.Queue
    $queue.Enqueue(@{Process=$Target;Handle=$root})
    $job = $null
    try {
        $job = New-Object VozShutdown.Job
        while ($queue.Count) {
            $parent = $queue.Dequeue()
            # Later children inherit the job, including those born after this snapshot.
            if (-not $parent.Handle.Assign($job)) { $parent.Handle.Terminate() }
            $children = @(Get-CimInstance Win32_Process -Filter ("ParentProcessId = " + $parent.Process.ProcessId) -ErrorAction Stop)
            foreach ($child in $children) {
                if ($seen.ContainsKey($child.ProcessId) -or $child.CreationDate -lt $parent.Process.CreationDate) { continue }
                if (-not $child.ExecutablePath) { throw 'Windows denied access to a Voz helper process path.' }
                $handle = [VozShutdown.ProcessHandle]::Open($child.ProcessId,$child.CreationDate.ToUniversalTime().Ticks,$child.ExecutablePath)
                if ($handle) {
                    $handles.Add($handle);$seen[$child.ProcessId]=$true;$queue.Enqueue(@{Process=$child;Handle=$handle})
                }
            }
        }
        $job.Terminate()
        foreach ($handle in $handles) { $handle.WaitForExit() }
    } finally {
        if ($job) { $job.Dispose() }
        foreach ($handle in $handles) { $handle.Dispose() }
    }
}

function Close-Voz([string]$Path,[bool]$Inspect) {
    if (-not [IO.Path]::IsPathRooted($Path) -or [IO.Path]::GetFileName($Path) -ine 'Voz.exe') { throw 'Invalid installed Voz executable path.' }
    $Path = [IO.Path]::GetFullPath($Path)
    $targets = @(Get-VozProcesses $Path)
    if (-not $targets.Count) { return 0 }
    if ($Inspect) { return 42 }

    $request = Start-Process -FilePath $Path -ArgumentList '--quit-for-update' -WindowStyle Hidden -PassThru -ErrorAction Stop
    $request.Dispose()
    for ($i = 0; $i -lt 6; $i++) {
        Start-Sleep -Milliseconds 500
        $targets = @(Get-VozProcesses $Path)
        if (-not $targets.Count) { return 0 }
    }
    $ids = @($targets | ForEach-Object { $_.ProcessId })
    foreach ($target in ($targets | Where-Object { $_.ParentProcessId -notin $ids })) { Stop-VozTree $target }
    for ($i = 0; $i -lt 20; $i++) {
        if (-not @(Get-VozProcesses $Path).Count) { return 0 }
        Start-Sleep -Milliseconds 100
    }
    throw 'Voz is still running. The installer will not replace its files.'
}

if ($MyInvocation.InvocationName -ne '.') {
    try { exit (Close-Voz $AppPath ([bool]$CheckOnly)) }
    catch { [Console]::Error.WriteLine($_.Exception.Message); exit 1 }
}
