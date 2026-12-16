SELECT 'users', id, email, name FROM users ORDER BY id;
SELECT 'clubs', id, name, slug FROM clubs ORDER BY id;
SELECT 'club_memberships', club_id, user_id, role FROM club_memberships ORDER BY club_id, user_id;
SELECT 'players', id, club_id, linked_user_id, display_name FROM players ORDER BY id;
SELECT 'tournaments', id, club_id, name, starts_on FROM tournaments ORDER BY id;
SELECT 'tournament_players', tournament_id, player_id, seed
FROM tournament_players ORDER BY tournament_id, player_id;
SELECT 'rounds', id, tournament_id, number FROM rounds ORDER BY id;
SELECT 'matches', id, club_id, tournament_id, round_id, white_player_id, black_player_id, result, played_on
FROM matches ORDER BY id;
