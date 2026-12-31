import { afterEach, expect, it, vi } from 'vitest';
import { ThisComputerAgent, battery } from './ThisComputerAgent.js';
import { WeatherAgent, sky } from './WeatherAgent.js';
import { readable } from '../gateway/plain.js';

afterEach(() => { vi.unstubAllGlobals(); });

it('knows the time and the free space without a command that needs an approval', async () => {
  const said = JSON.parse(await new ThisComputerAgent().perform());
  expect(said).toMatchObject({ status: 'success', time_zone: Intl.DateTimeFormat().resolvedOptions().timeZone, disk: { free_gb: expect.any(Number), total_gb: expect.any(Number) } });
  expect(said.now).toContain(String(new Date().getFullYear()));
  expect(said.disk.free_gb).toBeLessThanOrEqual(said.disk.total_gb);
});

it('reads a battery, and names none where there is none', () => {
  expect(battery("Now drawing from 'Battery Power'\n -InternalBattery-0 (id=1)\t87%; discharging; 5:12 remaining present: true")).toEqual({ percent: 87, state: 'discharging' });
  expect(battery("Now drawing from 'AC Power'\n")).toBeUndefined();
});

const day = { time: ['2026-12-23'], weather_code: [61], temperature_2m_max: [55], temperature_2m_min: [41], precipitation_probability_max: [null] };
const now = { time: '2026-12-23T14:00', temperature_2m: 51.2, apparent_temperature: 49, relative_humidity_2m: 60, weather_code: 0, wind_speed_10m: 5 };
const town = (admin1: string, country: string, latitude: number) => ({ name: 'Paris', admin1, country, latitude, longitude: 1 });
const net = (results?: object[]) => {
  const asked: string[] = [];
  vi.stubGlobal('fetch', async (url: string) => { asked.push(url); return Response.json(url.includes('geocoding') ? { results } : { current: now, daily: day }); });
  return asked;
};

it('tells the weather of the place that was meant, in the units used there', async () => {
  const asked = net([town('Île-de-France', 'France', 48.8), town('Texas', 'United States', 33.6)]);
  const said = JSON.parse(await new WeatherAgent().perform({ place: 'Paris, Texas', days: 99 }));
  expect(said).toMatchObject({ status: 'success', place: 'Paris, Texas, United States', units: '°F, mph', now: { sky: 'clear', temperature: 51.2 }, days: [{ sky: 'rain', chance_of_rain: '0%' }] });
  expect(said.message).toBe('Paris, Texas, United States: 51°F and clear now, feels like 49°F, wind 5 mph, humidity 60%.\n- Today: rain, 41°F to 55°F, chance of rain 0%');
  expect(asked[0]).toMatch(/name=Paris$/);
  expect(asked[1]).toMatch(/latitude=33\.6.*forecast_days=7.*fahrenheit/);
  expect(JSON.parse(await new WeatherAgent().perform({ place: 'Paris, TX, USA' }))).toMatchObject({ place: 'Paris, Texas, United States' });
  const other = JSON.parse(await new WeatherAgent().perform({ place: 'Paris, Ohio' }));
  expect(other).toMatchObject({ status: 'error', did_you_mean: ['Paris, Île-de-France, France', 'Paris, Texas, United States'] });
  expect(JSON.parse(await new WeatherAgent().perform({ place: 'Paris' }))).toMatchObject({ place: 'Paris, Île-de-France, France', units: '°C, km/h' });
});

it('says so when there is no such place, none was named, or nobody answers', async () => {
  net();
  expect(JSON.parse(await new WeatherAgent().perform({ place: 'Nowhereville' }))).toMatchObject({ status: 'error', message: expect.stringContaining('Nowhereville') });
  expect(JSON.parse(await new WeatherAgent().perform({}))).toMatchObject({ status: 'error' });
  vi.stubGlobal('fetch', async () => new Response('', { status: 503 }));
  expect(JSON.parse(await new WeatherAgent().perform({ place: 'Paris' }))).toMatchObject({ status: 'error', message: expect.stringContaining('503') });
});

it('has a word for every kind of sky', () => {
  expect([0, 2, 3, 45, 53, 61, 73, 81, 86, 95].map(sky)).toEqual(['clear', 'partly cloudy', 'overcast', 'fog', 'drizzle', 'rain', 'snow', 'rain showers', 'snow showers', 'thunderstorm']);
});

it('names the days of that place in words, and a person reads only the words', async () => {
  vi.stubGlobal('fetch', async (url: string) => Response.json(url.includes('geocoding') ? { results: [town('Texas', 'United States', 33.6)] }
    : { current: { ...now, temperature_2m: -0.3 }, daily: { time: ['2026-12-31', '2027-01-01'], weather_code: [0, 61], temperature_2m_max: [53.3, 55], temperature_2m_min: [25.7, 41], precipitation_probability_max: [0, 57] } }));
  const said = await new WeatherAgent().perform({ place: 'Paris, Texas' });
  expect(readable(said)).toBe('Paris, Texas, United States: 0°F and clear now, feels like 49°F, wind 5 mph, humidity 60%.\n- Today: clear, 26°F to 53°F, chance of rain 0%\n- Friday: rain, 41°F to 55°F, chance of rain 57%');
  // Only an agent that says so, and when it went well.
  expect(readable(JSON.stringify({ status: 'success', message: 'Fine', message_has_all: true, error: 'boom' }))).toContain('boom');
  expect(readable(JSON.stringify({ status: 'error', message: 'No', message_has_all: true, why: 'closed' }))).toContain('closed');
  expect(readable(JSON.stringify({ status: 'success', message: 'Two songs', count: 2 }))).toContain('count: 2');
});

it('tells whether the internet answers, and else which half of the way is missing', async () => {
  const { online } = await import('./ThisComputerAgent.js'), net = (address: string, internal = false) => () => ({ en0: [{ address, internal }] }) as never;
  const no = async () => false, asked: string[] = [];
  expect(await online(async url => { asked.push(url); return url.includes('github'); }, net('10.0.0.5'))).toBe('The internet answers (I asked github.com).');
  expect(asked).toEqual(['https://github.com', 'https://api.open-meteo.com']); // Nobody else hears of it.
  expect(await online(async url => url.includes('meteo'), net('10.0.0.5'))).toContain('api.open-meteo.com');
  let stopped = false; // And then the other one is let go.
  await online((url, stop) => url.includes('github') ? new Promise<boolean>(() => { stop.addEventListener('abort', () => { stopped = true; }); }) : Promise.resolve(true), net('10.0.0.5')); expect(stopped).toBe(true);
  // The first yes is enough: the other one may hang.
  expect(await online(url => url.includes('github') ? new Promise<boolean>(() => {}) : Promise.resolve(true), net('10.0.0.5'))).toContain('api.open-meteo.com');
  expect(await online(no, net('10.0.0.5'))).toMatch(/does not answer me\. This computer is in a network/);
  for (const nets of [net('127.0.0.1', true), net('169.254.3.4'), net('fe80::1'), () => ({})]) expect(await online(no, nets)).toMatch(/in no network/);
});

it('is a whole command by its bare name, as jobs say it', async () => {
  const { command } = await import('../gateway/plain.js');
  expect(command('Run ThisComputer', new Map([['ThisComputer', new ThisComputerAgent()]]) as never)).toEqual({ tool: 'ThisComputer', kwargs: {} });
});

it('lets go at once of an address that never answers', async () => {
  const { answers } = await import('./ThisComputerAgent.js'), { createServer } = await import('node:net');
  const open = new Set<import('node:net').Socket>(), mute = createServer(socket => { open.add(socket.on('error', () => {}).on('close', () => open.delete(socket)).resume()); });
  await new Promise<void>(up => mute.listen(0, '127.0.0.1', up));
  const stop = new AbortController(), said = answers(`https://127.0.0.1:${(mute.address() as { port: number }).port}`, stop.signal);
  await vi.waitFor(() => expect(open.size).toBe(1)); stop.abort();
  expect(await said).toBe(false); await vi.waitFor(() => expect(open.size).toBe(0));
  await new Promise(down => mute.close(down)); expect(await answers('https://127.0.0.1:1', new AbortController().signal)).toBe(false);
});
