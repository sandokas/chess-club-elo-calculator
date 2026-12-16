WITH account AS (
  INSERT INTO users (email, name)
  VALUES ('organizer@example.test', 'Migration Organizer')
  RETURNING id
), club AS (
  INSERT INTO clubs (name, slug)
  VALUES ('Migration Chess Club', 'migration-chess-club')
  RETURNING id
), membership AS (
  INSERT INTO club_memberships (club_id, user_id, role)
  SELECT club.id, account.id, 'organizer' FROM club CROSS JOIN account
), white_player AS (
  INSERT INTO players (club_id, linked_user_id, display_name)
  SELECT club.id, account.id, 'White Player' FROM club CROSS JOIN account
  RETURNING id
), black_player AS (
  INSERT INTO players (club_id, display_name)
  SELECT id, 'Black Player' FROM club
  RETURNING id
), tournament AS (
  INSERT INTO tournaments (club_id, name, starts_on)
  SELECT id, 'Migration Tournament', '2026-01-01' FROM club
  RETURNING id
), entrants AS (
  INSERT INTO tournament_players (tournament_id, player_id, seed)
  SELECT tournament.id, white_player.id, 1 FROM tournament CROSS JOIN white_player
  UNION ALL
  SELECT tournament.id, black_player.id, 2 FROM tournament CROSS JOIN black_player
), fixture_round AS (
  INSERT INTO rounds (tournament_id, number)
  SELECT id, 1 FROM tournament
  RETURNING id
)
INSERT INTO matches (
  club_id, tournament_id, round_id, white_player_id, black_player_id, result, played_on
)
SELECT club.id, tournament.id, fixture_round.id, white_player.id, black_player.id, 0.5, '2026-01-01'
FROM club CROSS JOIN tournament CROSS JOIN fixture_round CROSS JOIN white_player CROSS JOIN black_player;
