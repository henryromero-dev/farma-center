-- Client accounts count as users, so the basic plan needs more room.
UPDATE plans SET max_users = 50 WHERE name = 'basic';
