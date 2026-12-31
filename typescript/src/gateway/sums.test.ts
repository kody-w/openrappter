import { describe, expect, it } from 'vitest';
import { asked } from './plain.js';
import { reckon } from './sums.js';

const now = new Date(2026, 11, 30, 16, 30);

describe('sums', () => {
  it.each([
    ['what is 12 * 7', '12 × 7 = 84.'], ['12*7', '12 × 7 = 84.'], ["What's 2+2?", '2 + 2 = 4.'], ['what is 3 times 4 plus 5', '3 × 4 + 5 = 17.'],
    ['5 + 3 * 2', '5 + 3 × 2 = 11.'], ['(5 + 3) * 2 =', '(5 + 3) × 2 = 16.'], ['what is 10 - 2 - 3', '10 - 2 - 3 = 5.'], ['what is 100 / 10 / 2', '100 ÷ 10 ÷ 2 = 5.'],
    ['what is 0.1 + 0.2', '0.1 + 0.2 = 0.3.'], ['1,200 * 3', '1,200 × 3 = 3,600.'], ['4 * -2', '4 × -2 = -8.'], ['what is 10 divided by 3', '10 ÷ 3 is about 3.3333.'],
    ['calculate 9/3', '9 ÷ 3 = 3.'], ['10-4=', '10 - 4 = 6.'], ['6 x 7', '6 × 7 = 42.'], ['please calculate 6 × 7', '6 × 7 = 42.'], ['(2 + 3) - 1', '(2 + 3) - 1 = 4.'],
    ['15% of 80', '15% of 80 = 12.'], ['what is 20 percent of $45.50?', '20% of $45.50 = $9.10.'], ['how much is 7.5% of 200', '7.5% of 200 = 15.'],
    ...['what is 1 / 0', '0 / 0 =', 'calculate 1/(1/0)', '2 / (3 / 0) + 1'].map(text => [text, 'Nothing can be divided by zero.']),
    ['what is 1000000000 / 7', '1,000,000,000 ÷ 7 is about 142,857,142.8571.'], ['calculate 10000000000000001 - 10000000000000000', '10,000,000,000,000,001 - 10,000,000,000,000,000 = 1.'],
    ['3 * 0.00005', '3 × 0.00005 = 0.00015.'], ['0.00125 * 0.5', '0.00125 × 0.5 = 0.000625.'], ['what is 1 / 6000', '1 ÷ 6,000 is about 0.0001667.'], ['what is 2 / 3 - 1', '2 ÷ 3 - 1 is about -0.3333.'],
    ['10 minus 4', '10 - 4 = 6.'], ['10 divided by 4', '10 ÷ 4 = 2.5.'], ['100 ÷ 4', '100 ÷ 4 = 25.'], ['10 − 4', '10 - 4 = 6.'], ['50% of $0.999', '50% of $0.999 is about $0.50.'], ['0.000097 * 0.000094', '0.000097 × 0.000094 = 0.000000009118.'],
    ['33% of $10.01', '33% of $10.01 is about $3.30.'], ['5% of $3,000', '5% of $3,000 = $150.'], ['1 - 1 + 0', '1 - 1 + 0 = 0.'],
  ])('%s', (text, said) => expect(reckon(text, now)).toBe(said));

  it.each(['what is 9/11', 'what is 24/7', 'what is 1/2', '555-1234', 'what is 867-5309', '2026-12-30', '10-4', '9/3', '42', 'what is 42', '-5', '(3)', '2x4', '1,5 * 2', '1.2.3 * 4', '12 * 7 apples', '80 + 15%', '15% of 80 + 20',
    '2 ** 3', '2 * ', '* 2', '(2 * 3', '2 * 3)', '2 (3)', 'what is 5 -', '3 * 1000000000000000', 'what is 5 * 3!', '3 + 4!', '404 - 555 - 0100', '12 / 25 / 2026', '24 / 7', '9 - 5', '- 5\n- 3\n+ 8', '5 +\n3', '1.000 * 3', '15% of 1.000', '10% of $1.500', '0.1% of $1', 'what is love', 'what is C++', 'call 12 * 7', '+1 404 555', 'Alex + Kim', 'what is + 2'])('leaves %s to somebody who thinks', text => expect(reckon(text, now)).toBeUndefined());

  it('agrees with the computer on many sums', () => {
    for (let i = 0; i < 2000; i++) {
      const [a, b, c] = [i * 7919 % 997, i * 104729 % 89 + 1, i * 31 % 13 / 4], text = `what is (${a} - ${b}) * ${c} + ${a} / ${b}`, want = (a - b) * c + a / b;
      const got = Number(/(?:= |about )(-?[\d,.]+)\.$/.exec(reckon(text, now)!)![1].replace(/,/g, ''));
      expect(Math.abs(got - want), text).toBeLessThan(6e-5);
    }
  });

  it('is quick, however a line is made', () => {
    const began = Date.now();
    for (const text of ['('.repeat(200), '1,'.repeat(100), '- '.repeat(100), `what is ${'1'.repeat(190)}`, `what is ${'9 * '.repeat(47)}9`, `what is ${'9 / 7 / '.repeat(23)}9`, '9'.repeat(5000)]) reckon(text, now);
    expect(Date.now() - began).toBeLessThan(500);
  });
});

describe('days', () => {
  it.each([
    ["what's the date tomorrow", 'Tomorrow is Thursday, December 31, 2026.'], ['What day is tomorrow?', 'Tomorrow is Thursday, December 31, 2026.'], ['what day was yesterday', 'Yesterday was Tuesday, December 29, 2026.'],
    ['what day was Christmas', 'December 25, 2026 was a Friday.'], ['what day was December 29', 'December 29, 2026 was a Tuesday.'], ['what day did February 29 fall on', 'February 29, 2024 was a Thursday.'], ['what day is January 3', 'January 3, 2027 is a Sunday.'], ['what day was July 4, 1976', 'July 4, 1976 was a Sunday.'], ['which day is the 3rd of Jan', 'January 3, 2027 is a Sunday.'],
    ['how many days until Christmas', '360 days, until Saturday, December 25, 2027.'], ['how many days until December 30', 'That is today, Wednesday, December 30, 2026.'], ['how many days until December 31?', '1 day, until Thursday, December 31, 2026.'],
    ['how many days is it until 1 April', '92 days, until Thursday, April 1, 2027.'], ['how many days until February 29', '426 days, until Tuesday, February 29, 2028.'],
  ])('%s', (text, said) => expect(reckon(text, now)).toBe(said));

  it.each(['what day was October 12, 1492', 'what day is January 1 0050', 'what day is February 30', 'how many days until January 3 2020', 'what day is my birthday', 'how many days until the party', 'what is tomorrow', 'what day is it', "what's the date tomorrow in Tokyo"])('leaves %s to somebody who thinks', text => expect(reckon(text, now)).toBeUndefined());
});

describe('the time elsewhere', () => {
  const noon = new Date('2026-12-30T17:00:00Z');
  it.each([['what time is it in Tokyo?', 'It is Thursday, December 31 at 2:00 AM in Tokyo (Asia/Tokyo).'], ["What's the time in new york right now", 'It is Wednesday, December 30 at 12:00 PM in New York (America/New_York).'],
    ['what time is it now in Kolkata', 'It is Wednesday, December 30 at 10:30 PM in Kolkata (Asia/Kolkata).'], ['what time is it in Port-au-Prince', 'It is Wednesday, December 30 at 12:00 PM in Port-Au-Prince (America/Port-au-Prince).'], ['what time is it in Apia', 'It is Thursday, December 31 at 6:00 AM in Apia (Pacific/Apia).']])('%s', (text, said) => expect(reckon(text, noon)).toBe(said));
  it.each(['what time is it in Samoa', 'what time is it in North', 'what time is it in Springfield', 'what time is it in the kitchen', 'what time is it in Tokyo when it is noon here', 'what time is it', 'what is the time in ../Tokyo', 'what time is it in Indiana/Knox'])('leaves to the AI: %s', text => expect(reckon(text, noon)).toBeUndefined());
});

it('is one of the things that work without an AI', async () => expect(await asked('what is 12 * 7', new Map())).toBe('12 × 7 = 84.'));

describe('units', () => {
  it.each([
    ['10 miles to km', '10 miles is about 16.0934 kilometers.'], ['what is 72 °F in celsius?', '72°F is about 22.2222°C.'], ['-40 C to F', '-40°C = -40°F.'], ['36.6 c to f', '36.6°C = 97.88°F.'], ['-273.15 C to F', '-273.15°C = -459.67°F.'],
    ['how many feet are in 3 meters', '3 meters is about 9.8425 feet.'], ['how many inches in a foot', '1 foot = 12 inches.'], ['please convert 5.5 lbs to kg', '5.5 pounds is about 2.4948 kilograms.'],
    ['1 inch in mm', '1 inch = 25.4 millimeters.'], ['how many kilometers is 10 miles', '10 miles is about 16.0934 kilometers.'], ['1 mm to miles', '1 millimeter is about 0.0000006214 miles.'], ['3,000 m to km', '3,000 meters = 3 kilometers.'],
  ])('%s', (text, said) => expect(reckon(text, now)).toBe(said));

  // Another kind, money, millions, "1.000" that is a thousand to many, a length below nothing, a gallon that is not the same everywhere.
  it.each(['100 pounds in dollars', '5 M to ft', '2 kg to km', '1.000 km to miles', '-5 km to miles', '5 gallons to liters', '-500 C to F', '-273.16 C to F', '-460 F to C', '10 km to km', 'what is 10 in to do', 'move 10 miles to km', 'how many c in 10 f', 'how many days in 3 weeks'])(
    'leaves "%s" to the AI', text => expect(reckon(text, now)).toBeUndefined());
});

describe('a weekday, and chance', () => {
  it.each([["what's the date next Friday?", 'The coming Friday is January 1, 2027, the one after that January 8, 2027.'], ['what is the date on friday', 'The coming Friday is January 1, 2027.'],
    ['what date is Wednesday', 'Today is Wednesday, December 30, 2026. The next Wednesday is January 6, 2027.'], ['when is this saturday', 'The coming Saturday is January 2, 2027.'],
    ['how many days until my birthday on March 3?', '63 days, until Wednesday, March 3, 2027.'], ['how many days until the party on January 1', '2 days, until Friday, January 1, 2027.'],
  ])('%s', (text, said) => expect(reckon(text, now)).toBe(said));

  it('does not pass over today', () => {
    for (const text of ['what is the date this Friday', 'when is Friday', "what's the date next friday"]) expect(reckon(text, new Date(2027, 0, 1, 12))).toBe('Today is Friday, January 1, 2027. The next Friday is January 8, 2027.');
  });
  it('throws, rolls and picks within bounds', () => {
    const many = (text: string) => new Set(Array.from({ length: 400 }, () => reckon(text, now)));
    expect([...many('Flip a coin!')].sort()).toEqual(['Heads.', 'Tails.']); expect([...many('roll a die')].sort()).toEqual([1, 2, 3, 4, 5, 6].map(n => `You rolled a ${n}.`));
    for (const said of many('roll two dice')) { const [, a, b, all] = /^You rolled (\d) \+ (\d) = (\d+)\.$/.exec(said!)!; expect(Number(a) + Number(b)).toBe(Number(all)); }
    expect([...many('pick a number between 3 and 1')].sort()).toEqual(['1.', '2.', '3.']); expect(reckon('pick a random number from 5 to 5', now)).toBe('5.');
  });
  it.each(['flip a coin and tell me a story', 'roll a dice in python', 'pick a number', 'pick a number between 1 and 10 that is prime', 'when is friday prayer', 'when is Friday the 13th', 'what date is next friday in the hebrew calendar', 'how many days until the 3 kings on January 6', 'how many days until the day before my exam on March 3', 'how many days until my visa expires if I entered on March 3',
    'how many days until the end of my trip that starts on March 3', 'how many days until the sale that ended on December 24', 'how many days to my goal if I start on March 3', 'how many days until my next payday, not the one on January 15'])(
    'leaves "%s" to the AI', text => expect(reckon(text, now)).toBeUndefined());

  it.each([ // It is 4:30 PM.
    ['how long until 5pm?', '30 minutes, until 5:00 PM.'], ['How many hours until midnight', '7 hours and 30 minutes, until 12:00 AM.'], ['how long is it until 17:00', '30 minutes, until 5:00 PM.'], ['how much time do I have until 6:15 pm?', '1 hour and 45 minutes, until 6:15 PM.'],
    ['how long until 9 am', '16 hours and 30 minutes, until 9:00 AM tomorrow.'], ['how long until tomorrow at 9am', '16 hours and 30 minutes, until 9:00 AM tomorrow.'], ['how many minutes until 4:31 pm', '1 minute, until 4:31 PM.'], ['how long till noon', '19 hours and 30 minutes, until 12:00 PM tomorrow.'],
  ])('%s', (text, is) => expect(reckon(text, now)).toBe(is));
  it.each(['how long until 5', 'how long until lunch', 'how long until the meeting at 5pm', 'how long until 25:00', 'how many tests until midnight', 'how long until 5pm in Tokyo', 'how many days until 5pm'])('leaves "%s" to the AI', text => expect(reckon(text, now)).toBeUndefined());
});
