/**
 * OpenRappter UI Entry Point
 */

import './components/app.js';
import './components/sidebar.js';
import './components/chat.js';
import './components/channels.js';
import './components/sessions.js';
import './components/cron.js';
import './components/config.js';
import './components/logs.js';
import './components/devices.js';
import './components/agents.js';
import './components/skills.js';
import './components/showcase.js';
import './components/pack.js';
import './components/accounts.js';
import './components/presence.js';
import './components/waiting.js';
import './components/debug.js';

// An iPhone or iPad enlarges the page when somebody taps a field with small letters, and leaves it so. With this it does not,
// and two fingers still enlarge it there. Elsewhere it would take that away, so only there.
if (/iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)) {
  document.querySelector('meta[name=viewport]')?.setAttribute('content', 'width=device-width, initial-scale=1.0, maximum-scale=1.0');
}

console.log('OpenRappter UI initialized');
