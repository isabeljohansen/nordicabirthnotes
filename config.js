// Fill these in from your Supabase project (Project Settings → API), then
// upload this file along with everything else. The anon key is safe to
// expose in client-side code by design — access to your data is enforced
// server-side by Row Level Security, not by keeping this key secret.
export const SUPABASE_URL = 'https://kixetiefeurluyjajufn.supabase.co';
export const SUPABASE_ANON_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImtpeGV0aWVmZXVybHV5amFqdWZuIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTAyODI0MzAsImV4cCI6MjEwNTg1ODQzMH0.IZYiBxxVJ0nr3n7qJwchHGThPw1Zq_EIypvhaKM579Q';

// The only login allowed into the board. This Supabase project is shared with
// the NARM quiz, whose sign-up form lets anyone make an account; the database
// also enforces this email (see the "board owner" block in schema.sql).
export const BOARD_OWNER_EMAIL = 'nordicabirth@gmail.com';
