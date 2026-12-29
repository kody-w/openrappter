### Security

- A Telegram bot answers only the people its owner let in. Before, anybody who found the bot could give work to the assistant, and so to the computer it runs on; the page's field for allowed chats did nothing. **If you use Telegram:** open the Channels page once after the update and use the link there. Until then the bot answers nobody, except in the chat that `CRON_TELEGRAM_CHAT_ID` names.
- A pack member's change to a scheduled job asks you first, whichever change it is, and the card says which agent does the job.

### Changed

- The Channels page sets up Telegram in three steps, says what went wrong, and says plainly that Discord and Slack are for sending only. Its forms for Telegram and Discord could not work: each sent the token under the name the other one uses.
