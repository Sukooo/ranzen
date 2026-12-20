# Changelog

## [0.4.5](https://github.com/Sukooo/ranzen/compare/v0.4.4...v0.4.5) (2026-12-20)


### Features

* **messages:** expose viewerId on MessageThread ([#16](https://github.com/Sukooo/ranzen/issues/16)) ([275bcdb](https://github.com/Sukooo/ranzen/commit/275bcdb5d0d7785d8ab8bdfc9e3d40b8555ebf8f))

## [0.4.4](https://github.com/Sukooo/ranzen/compare/v0.4.3...v0.4.4) (2026-12-19)


### Features

* **messages:** read and write Nachrichten conversations ([#14](https://github.com/Sukooo/ranzen/issues/14)) ([19fa338](https://github.com/Sukooo/ranzen/commit/19fa33888065a80ae5fec21640bab934b1599524))

## [0.4.3](https://github.com/Sukooo/ranzen/compare/v0.4.2...v0.4.3) (2026-12-06)


### Bug Fixes

* **lessons:** say where a course link outside a card sits ([#12](https://github.com/Sukooo/ranzen/issues/12)) ([ad10ab4](https://github.com/Sukooo/ranzen/commit/ad10ab49d18c7e94312422cdfc55948bcf792ced))

## [0.4.2](https://github.com/Sukooo/ranzen/compare/v0.4.1...v0.4.2) (2026-11-03)


### Features

* **lessons:** hand in files ([#9](https://github.com/Sukooo/ranzen/issues/9)) ([bca2a48](https://github.com/Sukooo/ranzen/commit/bca2a48f3039e84da7a75076c5931ab355a1c85a))


### Bug Fixes

* **calendar:** never drop events from the list silently ([#10](https://github.com/Sukooo/ranzen/issues/10)) ([0a36f47](https://github.com/Sukooo/ranzen/commit/0a36f4796517946700ec51822c6cbb0ba5bea596)), closes [#8](https://github.com/Sukooo/ranzen/issues/8)

## [0.4.1](https://github.com/Sukooo/ranzen/compare/v0.4.0...v0.4.1) (2026-11-01)


### Features

* **calendar:** add Kalender app with events, categories and event details ([8559602](https://github.com/Sukooo/ranzen/commit/8559602cd22de57919b3de3d81d2a5dfb9e22220))

## [0.4.0](https://github.com/Sukooo/ranzen/compare/v0.3.0...v0.4.0) (2026-10-28)


### ⚠ BREAKING CHANGES

* `Substitution.periodNumbers` and `Day.rotation` are new required fields. Code that builds these objects itself (fixtures, mocks) must add them.

### Features

* add Kurswahl Online client and SPH rotation/period numbers ([#4](https://github.com/Sukooo/ranzen/issues/4)) ([d1d2e82](https://github.com/Sukooo/ranzen/commit/d1d2e825e50fed86573da442513d4f92bd4538dc))

## [0.3.0](https://github.com/Sukooo/ranzen/compare/v0.2.1...v0.3.0) (2026-10-18)


### ⚠ BREAKING CHANGES

* **lessons:** Periods.from and Periods.to can be null.

### Bug Fixes

* **lessons:** keep key text as written and fail on unknown course cards ([#2](https://github.com/Sukooo/ranzen/issues/2)) ([b64d804](https://github.com/Sukooo/ranzen/commit/b64d804bd0e489452631d8059b3adbc46c7f7658))

## [0.2.1](https://github.com/Sukooo/ranzen/compare/v0.2.0...v0.2.1) (2026-10-18)


### Miscellaneous Chores

* release 0.2.1 ([4f3609a](https://github.com/Sukooo/ranzen/commit/4f3609a2edc2b57b6b0b33e6abb49ad94b972f3c))
