/**
 * WeatherAgent - the weather now and for the next days, for a place that was named. From open-meteo.com, which needs no key.
 * Only the name of the place leaves this computer.
 */
import { z } from 'zod';
import { BasicAgent } from './BasicAgent.js';
import type { AgentMetadata } from './types.js';

const places = z.object({ results: z.array(z.object({ name: z.string(), admin1: z.string().optional(), country: z.string().optional(),
  latitude: z.number(), longitude: z.number() })).optional() });
const weather = z.object({
  current: z.object({ time: z.string(), temperature_2m: z.number(), apparent_temperature: z.number(), relative_humidity_2m: z.number(), weather_code: z.number(), wind_speed_10m: z.number() }),
  daily: z.object({ time: z.string().array(), weather_code: z.number().array(), temperature_2m_max: z.number().array(), temperature_2m_min: z.number().array(),
    precipitation_probability_max: z.number().nullable().array() }),
});
/** The WMO's numbers, as open-meteo gives them. */
export const sky = (code: number) => code === 0 ? 'clear' : code <= 2 ? 'partly cloudy' : code === 3 ? 'overcast' : code <= 48 ? 'fog' : code <= 57 ? 'drizzle'
  : code <= 67 ? 'rain' : code <= 77 ? 'snow' : code <= 82 ? 'rain showers' : code <= 86 ? 'snow showers' : 'thunderstorm';

const states = Object.fromEntries(('AL Alabama,AK Alaska,AZ Arizona,AR Arkansas,CA California,CO Colorado,CT Connecticut,DE Delaware,DC District of Columbia,FL Florida,GA Georgia,HI Hawaii,ID Idaho,IL Illinois,'
  + 'IN Indiana,IA Iowa,KS Kansas,KY Kentucky,LA Louisiana,ME Maine,MD Maryland,MA Massachusetts,MI Michigan,MN Minnesota,MS Mississippi,MO Missouri,MT Montana,NE Nebraska,NV Nevada,NH New Hampshire,'
  + 'NJ New Jersey,NM New Mexico,NY New York,NC North Carolina,ND North Dakota,OH Ohio,OK Oklahoma,OR Oregon,PA Pennsylvania,RI Rhode Island,SC South Carolina,SD South Dakota,TN Tennessee,TX Texas,'
  + 'UT Utah,VT Vermont,VA Virginia,WA Washington,WV West Virginia,WI Wisconsin,WY Wyoming').split(',').map(one => [one.slice(0, 2).toLowerCase(), one.slice(3).toLowerCase()]));
const short: Record<string, string> = { usa: 'united states', us: 'united states', 'd.c.': 'district of columbia', 'czech republic': 'czechia', turkey: 'türkiye', turkiye: 'türkiye', 'u.s.': 'united states', 'u.s.a.': 'united states', america: 'united states', uk: 'united kingdom', ...states };

export class WeatherAgent extends BasicAgent {
  constructor() {
    const metadata: AgentMetadata = {
      name: 'Weather',
      description: 'The weather right now and for the next days in a place. Use it for every question about the weather. If no place was named and none is known, ask which.',
      parameters: { type: 'object', properties: {
        place: { type: 'string', description: 'A town, and what sets it apart from others of that name: "Atlanta, Georgia", "Paris, France".' },
        days: { type: 'integer', description: 'How many days ahead, 1 to 7 (default 3).' },
        units: { type: 'string', enum: ['fahrenheit', 'celsius'], description: 'Fahrenheit for a place in the United States, else celsius.' },
      }, required: ['place'] },
    };
    super('Weather', metadata);
  }

  async perform(kwargs: Record<string, unknown>): Promise<string> {
    const place = typeof kwargs.place === 'string' ? kwargs.place.trim() : '';
    if (!place) return JSON.stringify({ status: 'error', message: 'Which place?' });
    const days = Math.min(7, Math.max(1, Math.round(Number(kwargs.days)) || 3));
    try {
      // The search knows towns only: what comes after the comma picks among those of the same name.
      const [town, ...rest] = place.split(',').map(part => part.trim());
      const { results = [] } = places.parse(await this.ask(`https://geocoding-api.open-meteo.com/v1/search?count=50&name=${encodeURIComponent(town)}`));
      const told = rest.map(part => part.toLowerCase()).filter(Boolean).map(part => short[part] ?? part);
      const at = results.find(r => told.every(part => [r.admin1, r.country].some(name => name?.toLowerCase().replace(/^(the|republic of) /, '') === part.replace(/^the /, ''))));
      // Never the weather of another town of the same name.
      if (!at) return JSON.stringify({ status: 'error', message: `No place called ${place} was found`, ...(results.length ? { did_you_mean: results.slice(0, 5).map(r => [r.name, r.admin1, r.country].filter(Boolean).join(', ')) } : {}) });
      const f = kwargs.units ? kwargs.units === 'fahrenheit' : at.country === 'United States';
      const { current, daily } = weather.parse(await this.ask(`https://api.open-meteo.com/v1/forecast?latitude=${at.latitude}&longitude=${at.longitude}&timezone=auto&forecast_days=${days}`
        + '&current=temperature_2m,apparent_temperature,relative_humidity_2m,weather_code,wind_speed_10m&daily=weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max'
        + (f ? '&temperature_unit=fahrenheit&wind_speed_unit=mph' : '')));
      const named = [at.name, at.admin1, at.country].filter(Boolean).join(', '), degrees = (t: number) => `${Math.round(t) || 0}°${f ? 'F' : 'C'}`;
      // The date is one of that place. Read as UTC, it stays the same day here.
      const weekday = (day: string, i: number) => i ? new Date(`${day}T00:00:00Z`).toLocaleDateString('en-US', { weekday: 'long', timeZone: 'UTC' }) : 'Today';
      const message = [`${named}: ${degrees(current.temperature_2m)} and ${sky(current.weather_code)} now, feels like ${degrees(current.apparent_temperature)}, wind ${Math.round(current.wind_speed_10m)} ${f ? 'mph' : 'km/h'}, humidity ${current.relative_humidity_2m}%.`,
        ...daily.time.map((day, i) => `- ${weekday(day, i)}: ${sky(daily.weather_code[i])}, ${degrees(daily.temperature_2m_min[i])} to ${degrees(daily.temperature_2m_max[i])}, chance of rain ${daily.precipitation_probability_max[i] ?? 0}%`)].join('\n');
      return JSON.stringify({
        status: 'success', message, message_has_all: true, place: named, units: f ? '°F, mph' : '°C, km/h',
        now: { at: current.time, sky: sky(current.weather_code), temperature: current.temperature_2m, feels_like: current.apparent_temperature, humidity: `${current.relative_humidity_2m}%`, wind: current.wind_speed_10m },
        days: daily.time.map((day, i) => ({ day, sky: sky(daily.weather_code[i]), high: daily.temperature_2m_max[i], low: daily.temperature_2m_min[i], chance_of_rain: `${daily.precipitation_probability_max[i] ?? 0}%` })),
        source: 'open-meteo.com',
      });
    } catch (error) {
      return JSON.stringify({ status: 'error', message: `The weather could not be read: ${error instanceof Error ? error.message : error}` });
    }
  }

  private async ask(url: string): Promise<unknown> {
    const reply = await fetch(url, { signal: AbortSignal.timeout(10_000) });
    if (!reply.ok) throw new Error(`HTTP ${reply.status}`);
    return reply.json();
  }
}
