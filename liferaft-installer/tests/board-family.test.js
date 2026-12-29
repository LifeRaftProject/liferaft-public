'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { family } = require('../lib/mini');

test('distinguish Classic ESP32 variants from S3, S2, P4 and unknown chips', () => {
  for (const [chip, expected] of [
    ['ESP32', 'esp32'], ['ESP32-D0WD', 'esp32'], ['ESP32-PICO-D4', 'esp32'],
    ['ESP32-S3', 'esp32s3'], ['esp32-s3', 'esp32s3'], ['ESP32-S2', 'esp32s2'],
    ['ESP32-P4', 'esp32p4'], ['STM32', null]
  ]) assert.equal(family(chip), expected, chip);
});
