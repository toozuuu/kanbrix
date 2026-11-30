-- Kanbrix UI is English-only; normalize stored personal language preferences.
UPDATE personal_preferences
SET language = 'en-US'
WHERE language IS DISTINCT FROM 'en-US';
