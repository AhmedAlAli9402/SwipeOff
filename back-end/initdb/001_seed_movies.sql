-- 001_seed_movies.sql
-- Demo movie data with trailers and posters (aligned with your schema)

insert into movie (title, year, genres, rating, runtime_min, trailer_url, poster_url, attributes)
values
  ('Inception', 2010, '{Sci-Fi,Thriller}', 8.8, 148,
   'https://www.youtube.com/watch?v=YoHD9XEInc0',
   '/assets/images/movies/inception.jpg', '{}'::jsonb),

  ('The Dark Knight', 2008, '{Action,Crime}', 9.0, 152,
   'https://www.youtube.com/watch?v=EXeTwQWrcwY',
   '/assets/images/movies/dark_knight.jpg', '{}'::jsonb),

  ('Interstellar', 2014, '{Sci-Fi,Drama}', 8.6, 169,
   'https://www.youtube.com/watch?v=zSWdZVtXT7E',
   '/assets/images/movies/interstellar.jpg', '{}'::jsonb),

  ('The Godfather', 1972, '{Crime,Drama}', 9.2, 175,
   'https://www.youtube.com/watch?v=sY1S34973zA',
   '/assets/images/movies/godfather.jpg', '{}'::jsonb),

  ('Parasite', 2019, '{Thriller,Drama}', 8.6, 132,
   'https://www.youtube.com/watch?v=SEUXfv87Wpk',
   '/assets/images/movies/parasite.jpg', '{}'::jsonb),

  ('La La Land', 2016, '{Romance,Musical}', 8.0, 128,
   'https://www.youtube.com/watch?v=0pdqf4P9MB8',
   '/assets/images/movies/lalaland.jpg', '{}'::jsonb),

  ('Mad Max: Fury Road', 2015, '{Action,Adventure}', 8.1, 120,
   'https://www.youtube.com/watch?v=hEJnMQG9ev8',
   '/assets/images/movies/madmax.jpg', '{}'::jsonb),

  ('The Matrix', 1999, '{Sci-Fi,Action}', 8.7, 136,
   'https://www.youtube.com/watch?v=vKQi3bBA1y8',
   '/assets/images/movies/matrix.jpg', '{}'::jsonb),

  ('The Shawshank Redemption', 1994, '{Drama}', 9.3, 142,
   'https://www.youtube.com/watch?v=6hB3S9bIaco',
   '/assets/images/movies/shawshank.jpg', '{}'::jsonb),

  ('Joker', 2019, '{Crime,Thriller}', 8.4, 122,
   'https://www.youtube.com/watch?v=zAGVQLHvwOY',
   '/assets/images/movies/joker.jpg', '{}'::jsonb),

  ('Avengers: Endgame', 2019, '{Action,Superhero}', 8.4, 181,
   'https://www.youtube.com/watch?v=TcMBFSGVi1c',
   '/assets/images/movies/endgame.jpg', '{}'::jsonb),

  ('Spider-Man: No Way Home', 2021, '{Action,Superhero}', 8.2, 148,
   'https://www.youtube.com/watch?v=JfVOs4VSpmA',
   '/assets/images/movies/spiderman_nowayhome.jpg', '{}'::jsonb),

  ('Oppenheimer', 2023, '{Drama,History}', 8.7, 180,
   'https://www.youtube.com/watch?v=uYPbbksJxIg',
   '/assets/images/movies/oppenheimer.jpg', '{}'::jsonb),

  ('Barbie', 2023, '{Comedy,Fantasy}', 7.0, 114,
   'https://www.youtube.com/watch?v=pBk4NYhWNMM',
   '/assets/images/movies/barbie.jpg', '{}'::jsonb),

  ('The Social Network', 2010, '{Drama,Biography}', 7.8, 120,
   'https://www.youtube.com/watch?v=lB95KLmpLR4',
   '/assets/images/movies/social_network.jpg', '{}'::jsonb),

  ('Fight Club', 1999, '{Drama,Thriller}', 8.8, 139,
   'https://www.youtube.com/watch?v=SUXWAEX2jlg',
   '/assets/images/movies/fight_club.jpg', '{}'::jsonb),

  ('Whiplash', 2014, '{Drama,Music}', 8.5, 106,
   'https://www.youtube.com/watch?v=7d_jQycdQGo',
   '/assets/images/movies/whiplash.jpg', '{}'::jsonb),

  ('Dune: Part One', 2021, '{Sci-Fi,Adventure}', 8.1, 155,
   'https://www.youtube.com/watch?v=n9xhJrPXop4',
   '/assets/images/movies/dune.jpg', '{}'::jsonb),

  ('Everything Everywhere All at Once', 2022, '{Action,Comedy,Sci-Fi}', 8.0, 139,
   'https://www.youtube.com/watch?v=wxN1T1uxQ2g',
   '/assets/images/movies/eeaao.jpg', '{}'::jsonb),

  ('The Grand Budapest Hotel', 2014, '{Comedy,Drama}', 8.1, 99,
   'https://www.youtube.com/watch?v=1Fg5iWmQjwk',
   '/assets/images/movies/grand_budapest.jpg', '{}'::jsonb);
