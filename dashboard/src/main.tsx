import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import { SignIn } from './SignIn';
import './styles.css';

// "/" is the public sign-in page; "/demo" (and later "/app") is the dashboard.
const path = location.pathname.replace(/\/$/, '');
const Page = path === '/demo' || path === '/app' ? App : SignIn;

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <Page />
  </StrictMode>,
);
