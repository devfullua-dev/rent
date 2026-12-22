# Зміни очікуваних значень в існуючих тестах

Запис додається в тому ж коміті, що й зміна: який тест, було, стало, чому.

## Етап 5

`packages/domain/src/rules.test.ts`. Причина одна: правила з 01.10.2027 потребують рушія версії 2.

| Тест | Було | Стало |
|---|---|---|
| refuses a rule newer than the engine | `ENGINE_VERSION` = 1 | `ENGINE_VERSION` = 2 |
| спільні дані `rules` (для тестів «refuses a rule newer…» і «tells which engine a month needs») | правило з 2027-10-01 потребує рушія 2 | потребує рушія 3, щоб лишатися новішим за код |
| tells which engine a month needs | місяцю 2027-10 потрібен рушій 2 | рушій 3 |
