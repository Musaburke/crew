import './storage';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App, Live } from './App';
import { SignIn } from './SignIn';
import { savedLook, wearLook } from './shared';
import './styles.css';

// "/" is the public sign-in page; "/demo" (and later "/app") is the dashboard.
const path = location.pathname.replace(/\/$/, '');
const Page = path === '/app' ? Live : path === '/demo' ? App : SignIn;

// Before the first paint, so light mode never flashes dark. The sign-in page is always dark.
if (Page !== SignIn) wearLook(savedLook());

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <Page />
  </StrictMode>,
);
