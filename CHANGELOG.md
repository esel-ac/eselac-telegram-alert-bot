# Changelog

All notable changes to this project will be documented in this file. See [commit-and-tag-version](https://github.com/absolute-version/commit-and-tag-version) for commit guidelines.

## [2.1.1](https://github.com/esel-ac/eselac-telegram-alert-bot/compare/v2.1.0...v2.1.1) (2026-12-13)

### Bug Fixes

* stop digest updates from keeping the age check pending ([09dc59f](https://github.com/esel-ac/eselac-telegram-alert-bot/commit/09dc59f1307a4e1a93d5a1f0d5d7df2cd4dd5e9f))

## [2.1.0](https://github.com/esel-ac/eselac-telegram-alert-bot/compare/v2.0.1...v2.1.0) (2026-12-09)

### Features

* add enable/disable bike API support ([75b110b](https://github.com/esel-ac/eselac-telegram-alert-bot/commit/75b110b3ff5f8eb3f831b2e706fa519b0841c8be))
* **docker:** publish versioned images to GHCR ([0f13911](https://github.com/esel-ac/eselac-telegram-alert-bot/commit/0f139113eb21026581ae5d3336ab8abb98cc4a55))
* restructure around the unified node-telegram-bot-api v2 API ([7119615](https://github.com/esel-ac/eselac-telegram-alert-bot/commit/711961532a405abe7ae27a5a36d3fce74e1782de))

## [2.0.1](https://github.com/esel-ac/eselac-telegram-alert-bot/compare/v2.0.0...v2.0.1) (2026-12-03)

### Bug Fixes

* **deps:** resolve dependency conflicts and migrate to node-telegram-bot-api 2 ([f57e21d](https://github.com/esel-ac/eselac-telegram-alert-bot/commit/f57e21d3b778dab61cd3a03743d7039149ebdc0d))
* **deps:** update all dependencies ([007ea65](https://github.com/esel-ac/eselac-telegram-alert-bot/commit/007ea65d95512dbd45ee62dd27155ce61b2e0f84))

## [2.0.0](https://github.com/esel-ac/eselac-telegram-alert-bot/compare/v1.19.3...v2.0.0) (2026-12-02)


### ⚠ BREAKING CHANGES

* beta is now prod: update all functions, remove checks

### Features

* beta is now prod: update all functions, remove checks ([b833b4a](https://github.com/esel-ac/eselac-telegram-alert-bot/commit/b833b4a13d01db298d0440cbc7db790711dbedb7))

## [1.19.3](https://github.com/esel-ac/eselac-telegram-alert-bot/compare/v1.19.2...v1.19.3) (2026-08-20)

### Bug Fixes

- wrong cron ([bf0f424](https://github.com/esel-ac/eselac-telegram-alert-bot/commit/bf0f42472acaf69440388d568969b8713c421dd7))

## [1.19.2](https://github.com/esel-ac/eselac-telegram-alert-bot/compare/v1.19.1...v1.19.2) (2026-08-20)

## [1.19.1](https://github.com/esel-ac/eselac-telegram-alert-bot/compare/v1.19.0...v1.19.1) (2026-08-07)

### Bug Fixes

- prefer active trackers and check for trackers.length > 0 to prevent deadTrackers check not firing/locations being wrong ([b5cd4f2](https://github.com/esel-ac/eselac-telegram-alert-bot/commit/b5cd4f2f8e2f8e26e5aae6534a71bab7f596fd78))

## [1.19.0](https://github.com/esel-ac/eselac-telegram-alert-bot/compare/v1.18.2...v1.19.0) (2026-08-04)

### Features

- add beta inspection support ([a19be65](https://github.com/esel-ac/eselac-telegram-alert-bot/commit/a19be65a9c1d56578744f20601d6080803fa95c1))

### Bug Fixes

- improve command handling ([3853978](https://github.com/esel-ac/eselac-telegram-alert-bot/commit/3853978764b501b633c360733e4703d678b26913))
- keep live location tracking bound to the followed bike ([f08c95a](https://github.com/esel-ac/eselac-telegram-alert-bot/commit/f08c95a4a2eaa082455fbc716b69d752605e74fa))

## [1.18.2](https://github.com/esel-ac/eselac-telegram-alert-bot/compare/v1.18.1...v1.18.2) (2026-07-21)

### Bug Fixes

- cron expression ([db2f24b](https://github.com/esel-ac/eselac-telegram-alert-bot/commit/db2f24b5fb611872b0b17a1af1ee22bf2c190706))

## [1.18.1](https://github.com/esel-ac/eselac-telegram-alert-bot/compare/v1.18.0...v1.18.1) (2026-07-20)

### Bug Fixes

- new node-telegram-bot-api syntax fixes ([2203811](https://github.com/esel-ac/eselac-telegram-alert-bot/commit/22038118be74a70e54add491a6340199cada4b5e))

## [1.18.0](https://github.com/esel-ac/eselac-telegram-alert-bot/compare/v1.17.1...v1.18.0) (2026-07-20)

### Features

- update dependencies ([ec9b1a2](https://github.com/esel-ac/eselac-telegram-alert-bot/commit/ec9b1a2779dbc541cfb30dce8c99f3d613998be0))

## [1.17.1](https://github.com/esel-ac/eselac-telegram-alert-bot/compare/v1.17.0...v1.17.1) (2026-06-20)

### Bug Fixes

- new backend link ([48c2fc1](https://github.com/esel-ac/eselac-telegram-alert-bot/commit/48c2fc1b9081901a3ad38ca1be11d1d9e7da2463))

## [1.17.0](https://github.com/esel-ac/eselac-telegram-alert-bot/compare/v1.16.0...v1.17.0) (2026-05-10)

### Features

- sort bike in bikesCheck by last inspection desc ([399f558](https://github.com/esel-ac/eselac-telegram-alert-bot/commit/399f558d8a2ba95712d14a2842ee42cad8577620))

## [1.16.0](https://github.com/esel-ac/eselac-telegram-alert-bot/compare/v1.15.0...v1.16.0) (2026-05-04)

### Features

- add bike mute feature, getState command and ignore alerts of bikes within subscriptions aswell ([1660a84](https://github.com/esel-ac/eselac-telegram-alert-bot/commit/1660a84867adcd9cb03ad1806f56c25aa975387b))

### Bug Fixes

- shorten timezone display ([def5039](https://github.com/esel-ac/eselac-telegram-alert-bot/commit/def5039dcacac7dc0aef9252833d2b26bc739f89))

## [1.15.0](https://github.com/esel-ac/eselac-telegram-alert-bot/compare/v1.14.3...v1.15.0) (2026-04-16)

### Features

- add beta endpoints where currently possible ([da047bb](https://github.com/esel-ac/eselac-telegram-alert-bot/commit/da047bb37d10b9583b822ba157a07d5583bd645c))

## [1.14.3](https://github.com/esel-ac/eselac-telegram-alert-bot/compare/v1.14.2...v1.14.3) (2026-04-14)

### Bug Fixes

- don’t send geofence warnings when theres an active livelocation of that bike ([6245748](https://github.com/esel-ac/eselac-telegram-alert-bot/commit/6245748f0660f0ed0c782024a66144c952fdd290))

## [1.14.2](https://github.com/esel-ac/eselac-telegram-alert-bot/compare/v1.14.1...v1.14.2) (2026-04-13)

### Bug Fixes

- add due inspections amount to inspection alert ([8b68797](https://github.com/esel-ac/eselac-telegram-alert-bot/commit/8b68797a56465ec0c38721c788234cb74f36b532))
- language ([61f530f](https://github.com/esel-ac/eselac-telegram-alert-bot/commit/61f530f22e1a04182e8ddeac85c1ad27369f350d))

## [1.14.1](https://github.com/esel-ac/eselac-telegram-alert-bot/compare/v1.14.0...v1.14.1) (2026-04-11)

### Bug Fixes

- add rate-limit to bikeCheck ([0b5309b](https://github.com/esel-ac/eselac-telegram-alert-bot/commit/0b5309bca89a23cc64dce946d90eab14e339bdfd))
- wrong request body in fetchWikiDocument ([0c51020](https://github.com/esel-ac/eselac-telegram-alert-bot/commit/0c5102031b2db6c4b2f4d2c13c889a1279de44b5))

## [1.14.0](https://github.com/esel-ac/eselac-telegram-alert-bot/compare/v1.13.0...v1.14.0) (2026-04-09)

### Features

- add tracker MAC address to liveLocation message ([e4183b4](https://github.com/esel-ac/eselac-telegram-alert-bot/commit/e4183b479793405b8c093728ed3743564d5bf981))

## [1.13.0](https://github.com/esel-ac/eselac-telegram-alert-bot/compare/v1.12.0...v1.13.0) (2026-04-09)

### Features

- add envVariable validation before startup ([4a6a09c](https://github.com/esel-ac/eselac-telegram-alert-bot/commit/4a6a09c566cd7ef54fedda035dcd0ff85bc9d889))

## [1.12.0](https://github.com/esel-ac/eselac-telegram-alert-bot/compare/v1.11.0...v1.12.0) (2026-04-09)

### Features

- add more logging ([af7986b](https://github.com/esel-ac/eselac-telegram-alert-bot/commit/af7986b4e21c1789e0853e04af4c6929f3958abb))

### Bug Fixes

- apply command handling refactorizations also to other commands ([0cf2137](https://github.com/esel-ac/eselac-telegram-alert-bot/commit/0cf2137ef8812593344a00e331a792c0edc7b4e7))
- clarify env variables names ([4c05794](https://github.com/esel-ac/eselac-telegram-alert-bot/commit/4c057946be1e0aa3c33e9c43718628fe084161bc))
- don’t send theft warnings when theres an active livelocation of that bike ([ea2d80f](https://github.com/esel-ac/eselac-telegram-alert-bot/commit/ea2d80f3d098f24bfde2761a0b2b938fdaed1816))

## [1.11.0](https://github.com/esel-ac/eselac-telegram-alert-bot/compare/v1.10.0...v1.11.0) (2026-04-08)

### Features

- automatically unpin message when liveLocation is stopped ([4aa5f3b](https://github.com/esel-ac/eselac-telegram-alert-bot/commit/4aa5f3b3dd8a74afd31ee25af1afe0d1f93e8e97))

## [1.10.0](https://github.com/esel-ac/eselac-telegram-alert-bot/compare/v1.9.0...v1.10.0) (2026-04-08)

### Features

- pin liveLocation messages on start ([6e4eb80](https://github.com/esel-ac/eselac-telegram-alert-bot/commit/6e4eb808f04bf1956082c41bdab7d92097ac1dab))
- reduce api calls by adding bike cache, simplify command handling, introduce state queue ([4740dbd](https://github.com/esel-ac/eselac-telegram-alert-bot/commit/4740dbd17c09b66a9f857dadada4757b8e8845be))

## [1.9.0](https://github.com/esel-ac/eselac-telegram-alert-bot/compare/v1.8.0...v1.9.0) (2026-04-08)

### Features

- add logger ([ce6bb49](https://github.com/esel-ac/eselac-telegram-alert-bot/commit/ce6bb4945fd621461316908049c9d077fa47bff9))
- major refactoring, replace momentjs with luxon ([ba659cd](https://github.com/esel-ac/eselac-telegram-alert-bot/commit/ba659cd7920f0f65ce9dddbd55ec8efcbad8bc05))

### Bug Fixes

- fix broken dependency version ([17dd4a3](https://github.com/esel-ac/eselac-telegram-alert-bot/commit/17dd4a33578ba19f4f32a7a8db6372dd8467c71f))
- fix reply_markup being lost on liveLocation update ([af93f77](https://github.com/esel-ac/eselac-telegram-alert-bot/commit/af93f77e6059519f401357195ae786ed138e0f7b))
- naming convention: "Id" -> "ID" ([f5bdd0f](https://github.com/esel-ac/eselac-telegram-alert-bot/commit/f5bdd0f68db869a6bc0dae486ccefe3a0d93daf7))
- variable names cleanup ([26e68e1](https://github.com/esel-ac/eselac-telegram-alert-bot/commit/26e68e1c9fe43bd47cd1717978218abcd69db2e0))

## [1.8.0](https://github.com/esel-ac/eselac-telegram-alert-bot/compare/v1.7.0...v1.8.0) (2026-04-08)

### Features

- Formatting and Community Hunt Feature ([81d32a2](https://github.com/esel-ac/eselac-telegram-alert-bot/commit/81d32a2dcfcdba7cd8d53057aa7fe9ddc616b7d3))
