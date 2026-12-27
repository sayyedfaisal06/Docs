import axios from 'axios';

export const api = axios.create({
  // The API is on this origin: Vercel serves both, and in development Vite proxies to it.
  baseURL: '/',
  timeout: 15_000,
});
