'use strict';
// The smallest numbers a complete run may report: every contract check passed and nothing skipped.
// Raise them when checks are added; a run with fewer checks must not count.
const CONTRACT_AT_LEAST = 317, TOTAL_AT_LEAST = 345;
function complete(log) {
  const summary = [...log.matchAll(/^Firmware in the emulator: (\d+) passed, (\d+) failed\r?$/gm)];
  const contract = [...log.matchAll(/^contract: (\d+) of (\d+) /gm)];
  return summary.length===1 && Number(summary[0][1])>=TOTAL_AT_LEAST && Number(summary[0][2])===0 &&
    contract.length===1 && contract[0][1]===contract[0][2] && Number(contract[0][1])>=CONTRACT_AT_LEAST &&
    !log.includes('[FAIL]') &&
    ['reset reboot complete before load',
    'direct WSL guest bursts',
    '12 requests at once','nine silent connections block nobody for long, round 1',
    'nine silent connections block nobody for long, round 2',
    'nine silent connections block nobody for long, round 3',
    'update: the same version again is refused','update: it stays after a restart','update: the log tells what happened','no crash except the planned one'].every(s=>log.includes('[PASS] '+s));
}
module.exports={complete,CONTRACT_AT_LEAST,TOTAL_AT_LEAST};
