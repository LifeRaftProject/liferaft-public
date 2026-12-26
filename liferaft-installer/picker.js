'use strict';
// Desktop port selector for the existing read-only chip check. No raw serial output is saved.
const fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const {spawnSync}=require('node:child_process');
const {identify,withTool}=require('./usb');
const ui=String.raw`
Add-Type -AssemblyName System.Windows.Forms
[Windows.Forms.Application]::EnableVisualStyles()
$window=New-Object Windows.Forms.Form
$window.Text='Life Raft Mini - Identify board'
$window.StartPosition='CenterScreen'
$window.ClientSize=New-Object Drawing.Size(480,205)
$window.FormBorderStyle='FixedDialog'
$window.MaximizeBox=$false
$info=New-Object Windows.Forms.Label
$info.SetBounds(20,18,440,53)
$info.Text='Choose the USB port of the ESP32. Identification briefly restarts the selected board. Disconnect any loads first. No firmware is written.'
$list=New-Object Windows.Forms.ComboBox
$list.SetBounds(20,80,435,30)
$list.DropDownStyle='DropDownList'
$ports=@([IO.Ports.SerialPort]::GetPortNames() | Where-Object {$_ -match '^COM[1-9][0-9]{0,3}$'} | Sort-Object)
foreach($p in $ports){[void]$list.Items.Add($p)}
$ok=New-Object Windows.Forms.Button
$ok.SetBounds(20,136,260,44)
$ok.Text='Restart and identify selected board'
$ok.DialogResult='OK'
$ok.Enabled=$false
$list.add_SelectedIndexChanged({$ok.Enabled=($list.SelectedIndex -ge 0)})
if($ports.Count -eq 1){$list.SelectedIndex=0}
if(!$ports.Count){$info.Text='No USB serial port found. Connect a data cable and reopen this window.'}
$cancel=New-Object Windows.Forms.Button
$cancel.SetBounds(300,136,155,44)
$cancel.Text='Cancel'
$cancel.DialogResult='Cancel'
$window.CancelButton=$cancel
$window.Controls.AddRange(@($info,$list,$ok,$cancel))
if($window.ShowDialog() -eq 'OK'){Write-Output $list.SelectedItem}
$window.Dispose()
`;
function launch(){
  const selection=spawnSync('powershell.exe',['-NoProfile','-STA','-Command',ui],{windowsHide:true,encoding:'utf8'});
  if(selection.status!==0)throw Error('Unable to open device selector.');
  const port=selection.stdout.trim();
  if(!port){console.log('Cancelled.');return;}
  if(!/^COM[1-9]\d{0,3}$/.test(port))throw Error('Invalid selection');
  return report(port);
}
function report(port){
  const result=withTool(read=>identify(port,read));
  const dir=path.join(os.homedir(),'.liferaft-build','mini','identification');
  fs.mkdirSync(dir,{recursive:true});
  fs.writeFileSync(path.join(dir,Date.now()+'.json'),JSON.stringify({port,...result}),{flag:'wx'});
  console.log(port,result.chip,'revision',result.revision??'unknown',result.bytes/1048576,'MB flash');
  console.log('Physical board model and existing firmware remain unverified.');
}
if(require.main===module)try{launch();}catch(e){console.error(e.message);process.exitCode=e.status||1;}
module.exports={ui,report};
