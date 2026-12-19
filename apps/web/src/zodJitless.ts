import { z } from 'zod';

// Строгий CSP веба запрещает eval/new Function. Отключаем JIT-проверку zod до того,
// как будут созданы первые схемы (импортируется первым в main.tsx): валидация работает и без JIT.
z.config({ jitless: true });
