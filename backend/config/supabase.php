<?php

return [
    'url' => env('SUPABASE_URL'),
    // Publishable key is used only for caller-scoped Auth and PostgREST requests.
    'publishable_key' => env('SUPABASE_PUBLISHABLE_KEY'),
    // Server-only credential used exclusively by Supabase Auth Admin endpoints.
    // Never expose this value to the frontend or commit it to source control.
    'secret_key' => env('SUPABASE_SECRET_KEY'),
    'frontend_url' => env('FRONTEND_URL'),
    'auth_user_timeout' => (int) env('SUPABASE_AUTH_USER_TIMEOUT', 10),
    // Login verification performs a token check, a pooled profile/roles read,
    // and a permissions read. Bound both the connection and response phases so
    // a stalled upstream returns a JSON 503 before PHP's request limit instead
    // of killing the response with a bare network error.
    'connect_timeout' => (int) env('SUPABASE_CONNECT_TIMEOUT', 3),
    'verification_timeout' => (int) env('SUPABASE_VERIFICATION_TIMEOUT', 8),
];
