# ADR 0002. Файли з експортом за замовчуванням

## Контекст

ТЗ дозволяє експорт за замовчуванням лише там, де його вимагає Next.js; винятки — тільки списком в ADR,
і перевірка читає цей список.

## Рішення

ESLint забороняє експорт за замовчуванням скрізь, крім файлів із цього списку. Кожен рядок виду
``- `шлях` `` читається з цього файлу під час запуску лінтера.

Інструменти, які вимагають експорт за замовчуванням від свого конфігураційного файлу:

- `eslint.config.mjs`
- `vitest.config.ts`
- `stryker.config.mjs`
- `vitest.domain.config.ts`
- `packages/db/drizzle.config.ts`
- `playwright.config.ts`

Файли маршрутів Next.js:

- `apps/web/app/**/{page,layout,loading,error,global-error,not-found,template,default}.tsx`
- `apps/web/next.config.ts`

## Наслідки

Новий виняток потребує зміни цього файлу, тому його видно в коміті.
