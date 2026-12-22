### Added

- **It looks whether what it learned still works.** The trial an ability passed is kept in a private list, for exactly the code that was learned. When the ability is used and was last found right more than three days ago, it is asked its trial again behind the same wall. When it is wrong by then, the answer says so, and a new version is proposed with a card. The old one stays until the new one is approved and has passed, and is kept beside it.
- **"That is wrong" mends an ability.** `LearnNew` can write one it learned anew, from what the person says is wrong with it.
