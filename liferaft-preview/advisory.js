'use strict'
// Optional local worksheet. Never connects to equipment or changes a mode.
function advisory({now,reading,enter,leave,previous,boot,manual=false}){
 if(!Number.isSafeInteger(now)||now<0||typeof boot!=='string'||!boot.trim()||
    ![enter,leave].every(n=>Number.isFinite(n)&&n>=0&&n<=100)||enter>=leave)throw Error('settings')
 const unknown=reason=>({boot,mode:null,reason})
 if(manual!==false)return unknown('manual override')
 if(!reading||!Number.isSafeInteger(reading.at)||reading.at<0||reading.at>now||
   !Number.isFinite(reading.percent)||reading.percent<0||reading.percent>100)return unknown('unknown')
 if(now-reading.at>=900000)return unknown('stale')
 const same=previous?.boot===boot&&previous.enter===enter&&previous.leave===leave&&
    previous.at<=reading.at&&now-previous.at<900000
 const mode=reading.percent<=enter?'conservation':reading.percent>=leave?'normal':
    same&&['normal','conservation'].includes(previous.mode)?previous.mode:null
 return {boot,at:reading.at,mode,enter,leave,reason:mode===null?'between thresholds':
   reading.percent>enter&&reading.percent<leave?'hold prior suggestion':'threshold reached'}
}
module.exports=advisory
