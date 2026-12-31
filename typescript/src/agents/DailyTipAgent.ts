/**
 * DailyTipAgent - a tip a day, as a notification.
 *
 * Sends a daily tip as a macOS/Linux notification that teaches the user
 * one thing a day for 30 days, with a command to try at once.
 *
 * Switched on and off in `raptr onboard --more`.
 *
 * Actions: tip (show today's), preview (show all), send (force specific day)
 */

import { onScreen } from '../gateway/reminders.js';
import fs from 'fs/promises';
import path from 'path';
import { HOME_DIR } from '../env.js';
import { BasicAgent } from './BasicAgent.js';
import type { AgentMetadata } from './types.js';

interface Tip {
  day: number;
  title: string;
  body: string;
  command: string;
}

/** Each command does what its tip says, also with no AI, and none sends anything out or deletes. Before you change one, type it. */
export const TIPS: Tip[] = [
  { day: 1, title: 'Welcome! 🦖', body: 'I run in the background of this computer. Ask me what I can do:', command: 'raptr "what can you do?"' },
  { day: 2, title: 'I remember things 🧠', body: 'Tell me something once, and it stays on this computer.', command: 'raptr "remember that I prefer dark mode"' },
  { day: 3, title: 'Ask me back 💬', body: 'What I remember, I can tell you again, also when no AI answers.', command: 'raptr "what do you remember about dark mode?"' },
  { day: 4, title: 'How am I doing? 📊', body: 'Whether I run, what I think with, and what is set up.', command: 'raptr status' },
  { day: 5, title: 'Timers and reminders ⏰', body: 'Say it as you would to a person. I tell you when it is time.', command: 'raptr "set a timer for 5 minutes"' },
  { day: 6, title: 'The weather 🌦️', body: 'For any town, now and for the next days.', command: 'raptr "weather in Paris, France"' },
  { day: 7, title: 'One week 📅', body: 'What happened on this computer, and what needs you.', command: 'raptr "what did you do this week?"' },
  { day: 8, title: 'Is this computer well? 🩺', body: 'Space, battery and memory, and how long it has been on.', command: 'raptr "how is this computer?"' },
  { day: 9, title: 'I also work by myself ⏱️', body: 'This tip is a scheduled job. No more tips: raptr onboard --more. All jobs:', command: 'raptr "Cron list"' },
  { day: 10, title: 'Quick sums 🧮', body: 'Exact, and without asking an AI.', command: 'raptr "what is 15% of 80?"' },
  { day: 11, title: 'A tidy memory 🧹', body: 'I can take out what is saved twice. This only shows what I would do.', command: 'raptr "Dream audit"' },
  { day: 12, title: 'Days to go 🎄', body: 'Until any day you name.', command: 'raptr "how many days until christmas?"' },
  { day: 13, title: 'My page 🖥️', body: 'Chat, agents, memory and jobs in your browser.', command: 'raptr --web' },
  { day: 14, title: 'Two weeks! 🎉', body: 'Miles, pounds, degrees: just ask.', command: 'raptr "10 miles to km"' },
  { day: 15, title: 'Agents you already have 🔎', body: 'I look for agents and skills on this computer and ask before I make anything of them.', command: 'raptr estate' },
  { day: 16, title: 'Your rappters 🦕', body: 'AIs made of your own agents, each with a memory of its own. Which there are:', command: 'raptr load' },
  { day: 17, title: 'A model of your own 🏠', body: 'With one on this computer I need no account, and keep thinking when the cloud is out.', command: 'raptr local' },
  { day: 18, title: 'The time elsewhere 🌍', body: 'Before you call somebody far away:', command: 'raptr "what time is it in Tokyo?"' },
  { day: 19, title: 'What runs here by itself 🔧', body: 'The background jobs of this computer, and which of them fail.', command: 'raptr device' },
  { day: 20, title: 'Room for more? 💾', body: 'How much of the disk is free.', command: 'raptr "how much space is left?"' },
  { day: 21, title: 'Three weeks! 🌟', body: 'The newest of what you asked me to remember:', command: 'raptr "Memory list"' },
  { day: 22, title: 'I notice my own mistakes 📋', body: 'What went wrong with me, and what became of it.', command: 'raptr findings' },
  { day: 23, title: 'Other AIs 🤝', body: 'Claude Code, Copilot and others you have met on this computer.', command: 'raptr rars' },
  { day: 24, title: 'More than one computer? 🖧', body: 'They can share the work, and I show how to connect them.', command: 'raptr pack' },
  { day: 25, title: 'I ask first ✋', body: 'What I may not do by myself waits for your answer here:', command: 'raptr needs' },
  { day: 26, title: 'Something is wrong? 🩹', body: 'This looks for it and says what to do.', command: 'raptr doctor' },
  { day: 27, title: 'A tool for other AIs 🛠️', body: 'Any program can use my agents, with no model.', command: 'raptr tools list' },
  { day: 28, title: 'Stay up to date ⬆️', body: 'Whether there is a newer version. Getting it is raptr update.', command: 'raptr update --check' },
  { day: 29, title: 'Who am I? 🥚', body: 'When I was born, and what has happened to me since.', command: 'raptr story' },
  { day: 30, title: 'You have seen it all! 🎓', body: 'This was the last tip. Every command there is:', command: 'raptr --help' },
];

export class DailyTipAgent extends BasicAgent {
  private stateFile: string;

  constructor() {
    const metadata: AgentMetadata = {
      name: 'DailyTip',
      description: 'Sends a daily onboarding tip as a native notification. Teaches one openrappter feature per day for 30 days.',
      parameters: {
        type: 'object',
        properties: {
          action: {
            type: 'string',
            description: 'The action to perform.',
            enum: ['tip', 'preview', 'send'],
          },
          day: {
            type: 'number',
            description: 'Force a specific day number (1-30) for send action.',
          },
        },
        required: [],
      },
    };
    super('DailyTip', metadata);
    this.stateFile = path.join(HOME_DIR, 'tip-state.json');
  }

  private async getState(): Promise<{ startDate: string; lastDay: number }> {
    try {
      const data = await fs.readFile(this.stateFile, 'utf-8');
      return JSON.parse(data);
    } catch {
      const state = { startDate: new Date().toISOString(), lastDay: 0 };
      await this.saveState(state);
      return state;
    }
  }

  private async saveState(state: { startDate: string; lastDay: number }): Promise<void> {
    await fs.writeFile(this.stateFile, JSON.stringify(state, null, 2));
  }

  private getTodayNumber(startDate: string): number {
    const start = new Date(startDate).getTime();
    const now = Date.now();
    return Math.floor((now - start) / 86400000) + 1;
  }

  async perform(kwargs: Record<string, unknown>): Promise<string> {
    let action = (kwargs.action as string) || 'tip';
    const forcedDay = kwargs.day as number | undefined;

    // Parse from query string for --exec usage
    const query = kwargs.query as string | undefined;
    if (query && !kwargs.action) {
      const q = query.toLowerCase().trim();
      if (q === 'preview' || q === 'all') action = 'preview';
      else if (q.match(/^\d+$/)) {
        action = 'send';
      } else if (q.startsWith('send') && q.match(/\d+/)) {
        action = 'send';
      } else {
        action = 'tip';
      }
    }

    switch (action) {
      case 'tip':
        return this.sendTodaysTip();
      case 'preview':
        return this.previewAll();
      case 'send':
        return this.sendSpecificDay(forcedDay ?? Number(/\d+/.exec(query ?? '')?.[0] ?? 1));
      default:
        return JSON.stringify({ status: 'error', message: `Unknown action: ${action}` });
    }
  }

  private async sendTodaysTip(): Promise<string> {
    const state = await this.getState();
    const dayNum = this.getTodayNumber(state.startDate);

    if (dayNum > 30) {
      return JSON.stringify({
        status: 'complete',
        message: 'All 30 tips have been delivered! 🎓',
        day: dayNum,
      });
    }

    // Don't resend same day
    if (state.lastDay >= dayNum) {
      const tip = TIPS[dayNum - 1];
      return JSON.stringify({
        status: 'already_sent',
        message: `Today's tip (day ${dayNum}) was already sent.`,
        tip: tip ? { title: tip.title, body: tip.body, command: tip.command } : null,
      });
    }

    const tip = TIPS[dayNum - 1];
    if (!tip) {
      return JSON.stringify({ status: 'error', message: `No tip for day ${dayNum}` });
    }

    onScreen(`${tip.body}\nTry: ${tip.command}`, tip.title, false);

    state.lastDay = dayNum;
    await this.saveState(state);

    return JSON.stringify({
      status: 'success',
      day: dayNum,
      tip: { title: tip.title, body: tip.body, command: tip.command },
      remaining: 30 - dayNum,
      data_slush: this.slushOut({
        signals: { day: dayNum, remaining: 30 - dayNum, title: tip.title },
      }),
    });
  }

  private async previewAll(): Promise<string> {
    const state = await this.getState();
    const currentDay = this.getTodayNumber(state.startDate);

    return JSON.stringify({
      status: 'success',
      current_day: currentDay,
      last_sent: state.lastDay,
      total_tips: TIPS.length,
      tips: TIPS.map(t => ({
        day: t.day,
        title: t.title,
        body: t.body,
        command: t.command,
        sent: t.day <= state.lastDay,
      })),
    });
  }

  private async sendSpecificDay(day: number): Promise<string> {
    if (!Number.isInteger(day) || day < 1 || day > 30) {
      return JSON.stringify({ status: 'error', message: 'Day must be 1-30' });
    }

    const tip = TIPS[day - 1];
    onScreen(`${tip.body}\nTry: ${tip.command}`, tip.title, false);

    return JSON.stringify({
      status: 'success',
      day,
      tip: { title: tip.title, body: tip.body, command: tip.command },
    });
  }
}
