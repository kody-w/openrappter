#!/bin/sh
# Conformance suite for contracts/rar-keeper.v1.json (provider side) and the consumer tests against the recorded
# Brainstem fake (fakes/brainstem/). Run from the repo root after `cargo build`.
set -eu
python3 scripts/contract.py --binary target/debug/rar-keeper --check
cargo test --test cli -- contract_ consumer_ an_mcp_client lower_layer_down
