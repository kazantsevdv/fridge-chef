import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { z } from 'zod';
import App from './App';
import './styles.css';

// Строгий CSP веба запрещает eval/new Function. Отключаем JIT-проверку zod,
// чтобы она не генерировала securitypolicyviolation (валидация работает и без JIT).
z.config({ jitless: true });

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
