# Package documentation templates

<p><strong><kbd>English</kbd></strong> <a href="./package-documentation.ko.md"><kbd>한국어</kbd></a></p>

Use the [ownership policy](../contracts/documentation-authority.md) to decide where a contract belongs. Write the English and Korean versions together. Keep commands, public identifiers and examples consistent; link to the same-language destination.

## Package README

Start with the package name and language switch. Use the following sections in order where applicable. Around **250 lines** is a prompt to review the scope, not a hard cap. Move a long recipe or option table before cutting a default, limitation or prerequisite needed for the first run. A short package needs no separate `docs/` if its README covers the contract.

| Section | What to write |
| --- | --- |
| Overview | What problem does this package solve, and when should I use it? |
| Installation | Give the install command, required peers and runtime prerequisites. |
| Quick Start | Show exact public imports, minimal setup, one action and the expected result. |
| Core APIs | Name the main exports and briefly describe what each does. |
| Defaults and Limitations | State essential defaults, opt-ins, guarantees, unsupported cases and caller responsibilities. |
| Documentation | Link `./docs/README.md` if present and the relevant shared contracts. |
| Related Packages | Link the alternatives or companions and say when to choose them. |
| Examples | Point to runnable examples and what to observe. |

## Package docs index

In `docs/README.md` inside the package, add a title, language switch and link back to `../README.md`. Group direct links to every local topic by reader need. For example, use the label “API reference” for `./reference/api.md` or “Configure retries” for `./guides/retries.md`. Existing flat topics such as `./retries.md` are equally valid. Link only to actual files, not just folders or intermediate indexes. Do not repeat the topic bodies.

## Topic pages

Choose a path by purpose. Create only the pages you need. Start with a title, language switch and link back to the package docs index. Use the [contract fields](../contracts/documentation-authority.md#markdown-contract-fields) for facts this page owns; link to other owners for the rest.

| Path under package `docs/` | Suggested outline |
| --- | --- |
| `guides/` | Goal → prerequisites → steps → expected result → failure recovery. |
| `reference/` | Public import → inputs and defaults → outputs and errors → limits and evidence. |
| `concepts/` | Problem → mental model → lifecycle and resource ownership → trade-offs. |
| `experimental/` | Stability warning → opt-in and version requirements → example → unsupported behavior and stable alternative, if any. |

When moving a topic, update both indexes and incoming links. Check old anchors, machine markers and their consumers before removing the original section.
