import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App, Live } from './App';
import { SignIn } from './SignIn';
import './styles.css';

// "/" is the public sign-in page; "/demo" (and later "/app") is the dashboard.
const path = location.pathname.replace(/\/$/, '');
const Page = path === '/app' ? Live : path === '/demo' ? App : SignIn;

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <Page />
  </StrictMode>,
);
