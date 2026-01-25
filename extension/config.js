// Stash Configuration
// Replace these with your Supabase project details

const CONFIG = {
  // Your Supabase project URL (from Project Settings > API)
  SUPABASE_URL: 'https://cjpoebnqffdkkbdvgftv.supabase.co',

  // Your Supabase anon/public key (from Project Settings > API)
  SUPABASE_ANON_KEY: 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImNqcG9lYm5xZmZka2tiZHZnZnR2Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3NjgzNTE5NDAsImV4cCI6MjA4MzkyNzk0MH0.7oEy0Wg_3zZihs6UB3hOyly8EOJWs_AUPI40_1ZDUgo',

  // Your web app URL (after deploying to Vercel/Netlify)
  WEB_APP_URL: 'https://belote-stash-6mxjzr19p-jason-belotes-projects.vercel.app',

  // Your user ID from Supabase (Authentication > Users)
  // For multi-user mode, this can be removed and auth will be required
  USER_ID: 'd2159a43-8832-44e5-b9c4-f2d8e76c70b1',

  // Google OAuth Client ID for Gmail integration (web app only)
  GOOGLE_OAUTH_CLIENT_ID: 'YOUR_GOOGLE_CLIENT_ID_HERE.apps.googleusercontent.com',
};

// Don't edit below this line
if (typeof module !== 'undefined') {
  module.exports = CONFIG;
}
