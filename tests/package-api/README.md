# Приёмка архива x-pipes

Из корня репозитория:

```sh
npm ci
npm run test:package
```

Для уже собранного `dist/`: `node --test tests/package-api/pack.test.mjs`.

Фикстура вызывает `npm pack` и устанавливает архив в два временных проекта.
Первый устанавливает Zod 4.3.6 и Standard Schema 1.1.0 и проверяет публичный API
в `ESNext`/`bundler`. Второй устанавливает только архив и TypeScript из прямых
зависимостей и проверяет декларации в ESM-проекте `NodeNext`. В обоих проектах
TypeScript 5.9.3 работает с `strict`, `skipLibCheck: false` и обоими значениями
`exactOptionalPropertyTypes`; после типизации выполняется прогон через
установленный пакет.
