/** The experimental part of the settings: what is left of it, and that settings from before still load. */
import { expect, it } from 'vitest';
import { experimentalConfigSchema, experimentalFeatureDescriptions } from '../../config/sections/experimental.js';
import { validateConfig } from '../../config/schema.js';

it('is off unless somebody turns it on', () => {
  expect(experimentalConfigSchema.parse({})).toMatchObject({ enabled: false, iMessageTwin: { enabled: false, maxMessagesPerHour: 10 } });
  expect(validateConfig({}).success).toBe(true);
});

it('describes exactly the features that have settings', () => {
  const { enabled: _, ...features } = experimentalConfigSchema.parse({});
  expect(Object.keys(experimentalFeatureDescriptions)).toEqual(Object.keys(features));
});

it('still loads settings that name the voice mode and the bar, which are gone', () => {
  const read = validateConfig({ experimental: { enabled: true, voiceMode: { enabled: true, engine: 'vosk' }, tuiBar: { refreshInterval: 5000 } } });
  expect(read.success).toBe(true);
  expect(read.data?.experimental?.enabled).toBe(true);
});
