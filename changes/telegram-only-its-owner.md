### Changed

- **Security:** a Telegram bot answers only the people its owner let in. Before, anybody who found the bot could give work to the assistant, and so to the computer it runs on; the page's field for allowed chats did nothing. **If you use Telegram:** open the Channels page once after the update and use the link there. Until then the bot answers nobody, except the person that `CRON_TELEGRAM_CHAT_ID` names. Questions that strangers left while no model answered are dropped.
- A pack member's change to a scheduled job asks you first, whichever change it is, and the card says which agent does the job.
- The Channels page sets up Telegram in three steps, says what went wrong, and says plainly that Discord and Slack are for sending only. Its forms for Telegram and Discord could not work: each sent the token under the name the other one uses.

### Fixed

- Two settings saved at the same moment could lose one of them, and now and then the GitHub sign-in in `~/.openrappter/.env`. They are saved one after the other now, whole or not at all, and notes in that file stay.
- After a change of the Telegram token the new bot could stay deaf until a restart.
