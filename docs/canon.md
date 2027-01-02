# What the owner has already laid down

Look here before designing anything. Two years of work came before OpenRappter, and most of what an organism like this needs
was specified or built there first. Everything below is public. Collected on 22 December 2026 by reading, not by running:
check a row against its source before you build on it.

## Which document counts

1. [RAPP/1](https://github.com/kody-w/rapp-1/blob/main/SPEC.md) for identity, frames, eggs, hashes and merge order.
2. [The Constitution](https://github.com/kody-w/RAPP/blob/main/CONSTITUTION.md) for everything else. Newer amendments win, and
   articles marked DRAFT are drafts.
3. [The Lexicon](https://github.com/kody-w/RAPP/blob/main/LEXICON.md) for words, and
   [the Zen](https://github.com/kody-w/RAPP/blob/main/ZEN.md), which every decision is held to.
4. [OpenRappter's own constitution](constitution.md) for what is only OpenRappter's. It stands under the three above.

## What exists

| Need | Already there | In OpenRappter |
|---|---|---|
| An identity | rappid, minted once (RAPP/1 §6) | yes, `typescript/src/story/` |
| A life story | frames in a body stream, `body.pulse` (RAPP/1 §7) | yes, unsigned and only at home: `raptr story` |
| Public and private | DOGG and GODD (Constitution, Articles XLVIII and LVI); an on-device splitter in [rapp-dog-hub](https://github.com/kody-w/rapp-dog-hub) | no |
| A new instance | eggs, and `grown_from` as its birth record (RAPP/1 §9) | no |
| Moving, conversation included | [rapp-brainfreeze](https://github.com/kody-w/rapp-brainfreeze) | no |
| Carrying soul, memory and agents | Keeper `carry` | yes |
| Cards, decks, seven words | [RAR](https://github.com/kody-w/RAR), `cards/CARDS.md` | yes; Keeper looks up older words only |
| A card that carries an organism | RAR, `cards/CARDS.md` | no |
| Uniting two histories | Dream-Catcher order (RAPP/1 §7.4), the hive profile in RAPP | its own ledger, `typescript/src/lan/ledger.ts` |
| Growing a missing ability | Wish Well (RAR, `stacks/wish-well`), marked staging | partly: `Wish` notices it, LearnNew writes it after a card, keeps it when it passes one trial, and asks it that trial again when it is used days later |
| Finding, writing and keeping an agent | LearnNew 3 (RAR, `agents/@rapp`), which keeps one only if its test passes | an older LearnNew, and Absorb |
| Unused abilities fading | Hebbian Synapse (RAR, `stacks/brain`) | no |
| Healing the whole | [Frame Chains](https://kody-w.github.io/frame-chains/paper.html) | partly, [homeostasis](homeostasis.md) |
| Changing how the Grail behaves without touching it | [grail-layers](https://github.com/kody-w/grail-layers) | partly: `raptr load` puts a rappter over it as one file, the door to a room of its own that its guid opens, and `raptr unload` takes it off; `raptr room` makes one that several share ([the stack](stack.md)) |

## Laws that are easy to break

- A Grail release is never edited (RAPP/1 §11.1). Adapt beside it.
- A move keeps the rappid (Constitution XXXIV). Hatching an egg mints a new one (RAPP/1 §9.4).
- Two organisms joined make a new one, a cross. The parents stay as they are (RAPP/1 §9.4).
- Each device writes its own stream. Two writers on one stream make a fork (RAPP/1 §7.6).
- Something public is safe because of what it may contain, never because it was cleaned (Article LVI, draft).
- A pulse suggests and records. It does not carry out changes by itself (Lexicon, word 9).

## Words already taken

Agent, not skill. Pulse, not health report. Cross, for a joined organism. `raptr hatch` is peer messaging and has
nothing to do with eggs. In the Lexicon, "bones" are an organism's public skeleton and "the membrane" divides public from
private; [Growth](growth.md) uses both words more loosely and says so.
