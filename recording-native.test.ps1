param([switch]$WatchdogOnly,[string]$PreviewDirectory)
$ErrorActionPreference = 'Stop'
$html = Get-Content -LiteralPath (Join-Path $PSScriptRoot 'index.html') -Raw
$scripts = @{}
foreach ($name in 'HOLD_PS', 'OVERLAY_PS') {
    $match = [regex]::Match($html, ('const ' + $name + '=`([\s\S]*?)`;'))
    if (-not $match.Success) { throw "Missing $name" }
    $script = $match.Groups[1].Value
    $scripts[$name] = $script
    $tokens = $null; $errors = $null
    [void][System.Management.Automation.Language.Parser]::ParseInput($script, [ref]$tokens, [ref]$errors)
    if ($errors.Count) { throw ($errors | Out-String) }
    $cs = [regex]::Match($script, '\$cs=@''\r?\n([\s\S]*?)\r?\n''@').Groups[1].Value
    Add-Type -ReferencedAssemblies System.Windows.Forms,System.Drawing -TypeDefinition $cs
}
. (Join-Path $PSScriptRoot 'audio-input.ps1')
[int[][]]$bindings=@([int[]]@(162,164),[int[]]@(160,164))
if(-not $WatchdogOnly){foreach ($case in @(
    @{Pressed=[int[]]@(162,164); Expected=0},
    @{Pressed=[int[]]@(160,164); Expected=1},
    @{Pressed=[int[]]@(164); Expected=-1},
    @{Pressed=[int[]]@(162,160,164); Expected=0}
)) {
    if([KH]::Match($bindings,$case.Pressed) -ne $case.Expected){throw 'Shortcut group selection failed'}
}}
Write-Output 'Native first/second shortcut matching passed.'
$pill = New-Object Pill
try {
    if ($pill.Width -ne 152 -or $pill.Height -ne 42) { throw 'Recording pill no longer has its original compact dimensions.' }
    Write-Output ("Native pill dimensions: {0}x{1}" -f $pill.Width, $pill.Height)
    foreach ($mode in 'muted','rec','rec2') {
        $levels = [float[]]@(0.1,0.3,0.5,0.7,0.8,0.4,0.2,0.6,0.9,0.5,0.2,0.3,0.7,0.5,0.2,0.1)
        $frame = $pill.RenderFrame($mode,'Webcam (HD Pro Webcam C920)',$levels)
        try {
            if ($frame.GetPixel(0,0).A -ne 0 -or $frame.GetPixel(151,41).A -ne 0) { throw 'Pill corners are not transparent.' }
            if ($frame.GetPixel(76,20).A -ne 255) { throw 'Pill body is not opaque.' }
            $blended = 0
            foreach ($x in 0..151) {
                foreach ($y in 0..41) {
                    $alpha = $frame.GetPixel($x,$y).A
                    if ($alpha -gt 0 -and $alpha -lt 255) { $blended++ }
                }
            }
            if ($blended -lt 100) { throw 'Pill outline is not smoothly alpha blended.' }
            $color = $frame.GetPixel(12,14)
            if ($mode -eq 'rec' -and $color.B -le $color.G) { throw 'First shortcut waveform is not blue.' }
            if ($mode -eq 'rec2' -and ($color.G -le $color.B -or $color.G -le $color.R)) { throw 'Second shortcut waveform is not green.' }
            if ($PreviewDirectory) { $frame.Save((Join-Path $PreviewDirectory ($mode+'.png')),[Drawing.Imaging.ImageFormat]::Png) }
        } finally { $frame.Dispose() }
        $pill.Draw($mode,'Webcam (HD Pro Webcam C920)',$levels)
    }
    Write-Output 'Recording and muted pill alpha edges and native layered drawing passed.'
} finally { $pill.Dispose() }
$click = New-Object Pill
$handler = [regex]::Match($scripts['OVERLAY_PS'], '\$f.Add_Click\(\{([^}]*)\}\)').Groups[1].Value
$click.Add_Click([scriptblock]::Create($handler))
$output = New-Object IO.StringWriter
$original = [Console]::Out
try {
    [Console]::SetOut($output)
    $method = $click.GetType().GetMethod('OnClick', [Reflection.BindingFlags]'Instance,NonPublic')
    [void]$method.Invoke($click, @([EventArgs]::Empty))
} finally { [Console]::SetOut($original); $click.Dispose() }
if ($output.ToString().Trim() -ne 'open') { throw 'Pill click did not reach its stdout control channel.' }
$output.Dispose()
Write-Output 'Native pill click-to-open control channel passed.'
$probe = New-Object VozAudio.Input('default')
try {
    Write-Output ("Live default input: {0}; muted={1}; level={2}; peak={3}" -f $probe.Name, $probe.Muted, $probe.Level, $probe.Peak)
} finally { $probe.Dispose() }
$rejected = $false
try { $probe = New-Object VozAudio.Input('Voz nonexistent test microphone'); $probe.Dispose() }
catch { $rejected = $_.Exception.Message -like '*not connected*' }
if (-not $rejected) { throw 'Missing input did not fail explicitly' }

# Exercise the actual watcher lifecycle with a fake WinMM device, without recording or installing a key hook.
Add-Type -TypeDefinition @'
using System;
using System.Collections.Generic;
namespace M {
 public static class W {
  public static List<string> Commands=new List<string>();
  public static int Failure;
  public static bool Held=true;
  public static short GetAsyncKeyState(int key) { return Held ? unchecked((short)0x8000) : (short)0; }
  public static int mciSendString(string c, object r, int l, IntPtr h) { Commands.Add(c); return c.StartsWith("record") ? Failure : 0; }
  public static int waveInGetNumDevs() { return 1; }
  public static int waveInGetDevCaps(IntPtr id, byte[] caps, int size) { return 0; }
 }
}
'@
$hold = $scripts['HOLD_PS']
$watchdog=$hold.Substring($hold.IndexOf('if($a -and $on -and -not $locked -and $hook'))
$watchdog=$watchdog.Substring(0,$watchdog.IndexOf('$now=[Environment]::TickCount'))
$a=$true;$on=$true;$locked=$false;$hook=$true;$recordGroup=0;$ks=[int[]]@(162,164);$ks2=[int[]]@(160,164)
[void][KH]::IdleMs()
Start-Sleep -Milliseconds 2600
Invoke-Expression $watchdog
if(-not $a){throw 'Physically held modifier keys stopped recording after 2.5 seconds'}
[M.W]::Held=$false
Invoke-Expression $watchdog
if($a){throw 'Released keys did not recover from a missed key-up event'}
Write-Output 'Physical-key watchdog checks passed.'
if($WatchdogOnly){return}
$functions = $hold.Substring($hold.IndexOf('function Mci('))
$functions = $functions.Substring(0, $functions.IndexOf('[int[]]$ks='))
Invoke-Expression $functions
$fin = $hold.Substring($hold.IndexOf('function AbortRecording('))
$fin = $fin.Substring(0, $fin.IndexOf('try { Health } catch'))
Invoke-Expression $fin
function SetFlag($value) { }
function Health() { }
$Mic = 'default'; $Out = 'unused.wav'; $z = [IntPtr]::Zero
foreach ($i in 1..2) {
    Warm
    Mci 'record h'
    $on = $true
    Fin
    if(-not [KH]::Processing){throw 'Finished capture did not block the next recording during processing'}
    [KH]::Processing=$false
    if ($on) { throw 'Finished capture remained active' }
    if ([M.W]::Commands[[M.W]::Commands.Count - 1] -ne 'close h') { throw 'Capture was kept open while idle' }
}
if (([M.W]::Commands | Where-Object { $_ -eq 'open new type waveaudio alias h' }).Count -ne 2) { throw 'Second capture did not reopen device' }
[M.W]::Failure = 5
$before = [M.W]::Commands.Count
try { Warm; Mci 'record h'; throw 'Recording error was ignored' }
catch { if ($_.Exception.Message -notlike '*Windows recording failed (5)*') { throw }; AbortRecording $_.Exception.Message }
if (([M.W]::Commands | Select-Object -Skip $before | Where-Object { $_ -like 'save *' }).Count) { throw 'Failed capture was saved' }
[M.W]::Failure=0;[KH]::FinishCapture()
$Lock='1';$lastTap=1000;$lastTapGroup=1;$on=$false;$pendingLock=-1;$pendingPress=-1
QueueLock 1200 1
ResumeLock 1250 $false
if($pendingLock -ne -1 -or $pendingPress -ne 1 -or $on){throw 'Second key-down was incorrectly treated as a confirmed double-tap'}
ConfirmLock 1400
if($pendingLock -ne 1){throw 'Short second tap was not preserved while processing'}
[KH]::Processing=$false
ResumeLock 1500 $false
if(-not $on -or -not $locked -or $recordGroup -ne 1 -or $pendingLock -ne -1){throw 'Queued double-tap did not start locked capture after acknowledgement'}
AbortRecording 'test cleanup'
[KH]::FinishCapture()
$lastTap=2000;$lastTapGroup=1
QueueLock 2200 1
ConfirmLock 2600
ResumeLock 2700 $false
if($on -or $pendingLock -ne -1){throw 'Long second press incorrectly started hands-free capture'}
if([KH]::Reserve()){throw 'Button reservation claimed an unfinished native result'}
[KH]::Release()
if(-not [KH]::Reserve()){throw 'Button reservation was not acknowledged'}
if([KH]::TryBeginCapture()){throw 'Native capture bypassed button reservation'}
QueueLock 2200 1
if($pendingPress -ne -1){throw 'Button reservation allowed a queued native lock'}
[KH]::Release()
if(-not [KH]::TryBeginCapture()){throw 'Native capture could not resume after button release'}
if([KH]::Reserve()){throw 'Button reservation competed with active native capture'}
[KH]::AbortCapture()
Write-Output 'Native parsing, compilation, endpoint health, and recording lifecycle checks passed.'

[KH]::FinishCapture();$recordGroup=0;$on=$false;$pendingHold=-1;$pendingLock=-1;$pendingPress=-1
if (-not (QueueHold 1) -or $pendingHold -ne 1) { throw 'Second shortcut pressed while processing was not queued.' }
ResumeHold 1 $true
if ($on) { throw 'Queued shortcut overwrote the previous native result.' }
[KH]::Release()
$resumeTime = [Diagnostics.Stopwatch]::StartNew()
ResumeHold 1 $true
$resumeTime.Stop()
if (-not $on -or $recordGroup -ne 1 -or $locked -or $resumeTime.ElapsedMilliseconds -ge 250) { throw 'Held second shortcut did not resume promptly after processing.' }
AbortRecording 'test held-switch cleanup'
[KH]::FinishCapture();$recordGroup=0;$pendingHold=-1
[void](QueueHold 1)
ResumeHold -1 $false
[KH]::Release()
ResumeHold -1 $false
if ($on -or $pendingHold -ne -1) { throw 'Released queued shortcut started a phantom recording.' }
[KH]::Reserve() | Out-Null
if (QueueHold 1) { throw 'Queued shortcut stole a talk-button reservation.' }
[KH]::Release()
Write-Output ('Held alternate shortcut resumption passed in {0} ms; cancellation and button isolation passed.' -f $resumeTime.ElapsedMilliseconds)

. (Join-Path $PSScriptRoot 'build\quit-voz.ps1')
$child = Start-Process powershell.exe -ArgumentList '-NoProfile','-NonInteractive','-Command','Start-Sleep -Seconds 30' -WindowStyle Hidden -PassThru
try {
    $identity = Get-CimInstance Win32_Process -Filter ("ProcessId = " + $child.Id)
    $wrong = [VozShutdown.ProcessHandle]::Open($child.Id,$identity.CreationDate.ToUniversalTime().Ticks-10000000,$identity.ExecutablePath)
    if ($wrong) { $wrong.Dispose();throw 'Shutdown accepted a recycled process identity.' }
    $handle = [VozShutdown.ProcessHandle]::Open($child.Id,$identity.CreationDate.ToUniversalTime().Ticks,$identity.ExecutablePath)
    if (-not $handle) { throw 'Native shutdown did not match its owned test process.' }
    try { $handle.Terminate() } finally { $handle.Dispose() }
    if (-not $child.WaitForExit(2000)) { throw 'Verified process-handle termination did not exit the owned test process.' }
} finally {
    if (-not $child.HasExited) { Stop-Process -Id $child.Id -Force }
    $child.Dispose()
}
Write-Output 'Native process handles reject mismatched identity and terminate only the owned test process.'
$eventName = 'VozShutdownTest-' + [Guid]::NewGuid().ToString('N')
$signal = New-Object Threading.EventWaitHandle -ArgumentList $false,'ManualReset',$eventName
$command = "[void][Threading.EventWaitHandle]::OpenExisting('$eventName').WaitOne(10000); Start-Process powershell.exe -ArgumentList '-NoProfile -NonInteractive -Command Start-Sleep -Seconds 30' -WindowStyle Hidden; Start-Sleep -Seconds 30"
$parent = Start-Process powershell.exe -ArgumentList '-NoProfile','-NonInteractive','-Command',$command -WindowStyle Hidden -PassThru
$job = New-Object VozShutdown.Job
$handle = $null;$descendant = $null
try {
    $identity = Get-CimInstance Win32_Process -Filter ("ProcessId = " + $parent.Id)
    $handle = [VozShutdown.ProcessHandle]::Open($parent.Id,$identity.CreationDate.ToUniversalTime().Ticks,$identity.ExecutablePath)
    $handle.Assign($job)
    [void](Get-CimInstance Win32_Process -Filter ("ParentProcessId = " + $parent.Id))
    [void]$signal.Set()
    foreach ($attempt in 1..40) {
        $later = Get-CimInstance Win32_Process -Filter ("ParentProcessId = " + $parent.Id) | Where-Object Name -eq 'powershell.exe' | Select-Object -First 1
        if ($later) { break }
        Start-Sleep -Milliseconds 100
    }
    if (-not $later) { throw 'Owned test helper did not start after the shutdown snapshot.' }
    $descendant = [Diagnostics.Process]::GetProcessById($later.ProcessId)
    [void]$descendant.Handle
    $job.Terminate()
    if (-not $parent.WaitForExit(2000) -or -not $descendant.WaitForExit(2000)) { throw 'A helper born after the snapshot escaped job shutdown.' }
} finally {
    $job.Terminate();$job.Dispose()
    if ($handle) { $handle.Dispose() }
    if (-not $parent.HasExited) { Stop-Process -Id $parent.Id -Force }
    $parent.Dispose()
    if ($descendant) { if (-not $descendant.HasExited) { Stop-Process -Id $descendant.Id -Force };$descendant.Dispose() }
    $signal.Dispose()
}
Write-Output 'Native job shutdown contains and terminates a helper born after the process snapshot.'
$command = "Start-Process powershell.exe -ArgumentList '-NoProfile -NonInteractive -Command Start-Sleep -Seconds 30' -WindowStyle Hidden; Start-Sleep -Seconds 30"
$parent = Start-Process powershell.exe -ArgumentList '-NoProfile','-NonInteractive','-Command',$command -WindowStyle Hidden -PassThru
$existingJob = New-Object VozShutdown.Job
$childHandle = $null;$descendant = $null
try {
    foreach ($attempt in 1..40) {
        $later = Get-CimInstance Win32_Process -Filter ("ParentProcessId = " + $parent.Id) | Where-Object Name -eq 'powershell.exe' | Select-Object -First 1
        if ($later) { break }
        Start-Sleep -Milliseconds 100
    }
    if (-not $later) { throw 'Owned child-job test helper did not start.' }
    $descendant = [Diagnostics.Process]::GetProcessById($later.ProcessId)
    [void]$descendant.Handle
    $childHandle = [VozShutdown.ProcessHandle]::Open($later.ProcessId,$later.CreationDate.ToUniversalTime().Ticks,$later.ExecutablePath)
    [void]$childHandle.Assign($existingJob)
    $identity = Get-CimInstance Win32_Process -Filter ("ProcessId = " + $parent.Id)
    Stop-VozTree $identity
    if (-not $parent.WaitForExit(2000) -or -not $descendant.WaitForExit(2000)) { throw 'Existing child-job membership blocked scoped shutdown.' }
} finally {
    if (-not $parent.HasExited) { Stop-Process -Id $parent.Id -Force }
    $parent.Dispose()
    if ($descendant) { if (-not $descendant.HasExited) { Stop-Process -Id $descendant.Id -Force };$descendant.Dispose() }
    if ($childHandle) { $childHandle.Dispose() }
    $existingJob.Dispose()
}
Write-Output 'Native scoped shutdown handles an existing incompatible child job.'
$script:fakeProcesses = @(
    [pscustomobject]@{ProcessId=10;ParentProcessId=1;ExecutablePath='C:\Apps\Voz.exe';CreationDate='first'},
    [pscustomobject]@{ProcessId=11;ParentProcessId=10;ExecutablePath='C:\Apps\Voz.exe';CreationDate='child'},
    [pscustomobject]@{ProcessId=99;ParentProcessId=1;ExecutablePath='C:\Other\Voz.exe';CreationDate='other'}
)
$script:stopped = @();$script:requests = 0;$script:refuse = $false
function Get-CimInstance { param($ClassName,$Filter,$ErrorAction) $script:fakeProcesses }
function Start-Sleep { param($Milliseconds) }
function Start-Process {
    param($FilePath,$ArgumentList,$WindowStyle,[switch]$PassThru,$ErrorAction)
    $script:requests++
    if ($FilePath -ne 'C:\Apps\Voz.exe' -or $ArgumentList -ne '--quit-for-update') { throw 'Installer requested an unrelated executable.' }
    $result = New-Object PSObject
    $result | Add-Member ScriptMethod Dispose {}
    $result
}
function Stop-VozTree($Target) {
    $script:stopped += $Target.ProcessId
    if (-not $script:refuse) { $script:fakeProcesses = @($script:fakeProcesses | Where-Object { $_.ExecutablePath -ne $Target.ExecutablePath }) }
}
if ((Close-Voz 'C:\Apps\Voz.exe' $true) -ne 42 -or $script:requests) { throw 'Installer inspection changed a running app.' }
if ((Close-Voz 'C:\Apps\Voz.exe' $false) -ne 0) { throw 'Installer did not confirm shutdown.' }
if ($script:stopped.Count -ne 1 -or $script:stopped[0] -ne 10 -or $script:fakeProcesses[0].ProcessId -ne 99) { throw 'Installer shutdown was not scoped to the installed process tree.' }
$script:fakeProcesses += [pscustomobject]@{ProcessId=12;ParentProcessId=1;ExecutablePath='C:\Apps\Voz.exe';CreationDate='refused'}
$script:refuse = $true
$rejected = $false
try { [void](Close-Voz 'C:\Apps\Voz.exe' $false) }
catch { $rejected = $_.Exception.Message -like '*still running*' }
if (-not $rejected) { throw 'Installer allowed replacement while Voz was still running.' }
Write-Output 'Installer exact-path/PID tree targeting, read-only inspection, and failed-shutdown blocking passed.'
