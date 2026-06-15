require('dotenv').config();
const express = require('express');
const path = require('path');
const fs = require('fs');
const sqlite3 = require('sqlite3').verbose();
const session = require('express-session');
const passport = require('passport');
const GoogleStrategy = require('passport-google-oauth20').Strategy;

const app = express();
const PORT = process.env.PORT || 3000;
const dbPath = path.join(__dirname, 'data', 'blog.db');
const dbExists = fs.existsSync(dbPath);

const missingEnv = [];
if (!process.env.GOOGLE_CLIENT_ID) missingEnv.push('GOOGLE_CLIENT_ID');
if (!process.env.GOOGLE_CLIENT_SECRET) missingEnv.push('GOOGLE_CLIENT_SECRET');
if (!process.env.SESSION_SECRET) missingEnv.push('SESSION_SECRET');

if (missingEnv.length > 0) {
  console.error('Missing required environment variables:', missingEnv.join(', '));
  console.error('Please add them to your .env file before starting the app.');
  process.exit(1);
}

app.set('view engine', 'ejs');
app.set('views', path.join(__dirname, 'views'));
app.use(express.static(path.join(__dirname, 'public')));
app.use(express.urlencoded({ extended: false }));
app.use(
  session({
    secret: process.env.SESSION_SECRET || 'keyboard-cat',
    resave: false,
    saveUninitialized: false,
    cookie: { maxAge: 24 * 60 * 60 * 1000 }
  })
);
app.use(passport.initialize());
app.use(passport.session());

const db = new sqlite3.Database(dbPath);

const categoryPages = {
  reviews: 'Reviews',
  lifestyle: 'Lifestyle',
  media: 'Media',
  running: 'Running',
  school: 'School',
  travel: 'Travel'
};

function getCategoryLabel(slug) {
  return categoryPages[slug?.toLowerCase()] || null;
}

function renderPostsPage(res, categoryLabel) {
  db.all(
    `SELECT id, title, summary, published_at, image_url, pinned, categories FROM posts ORDER BY pinned DESC, published_at DESC`,
    (err, rows) => {
      if (err) {
        console.error('Database query error:', err);
        return res.status(500).send('Unable to load blog posts.');
      }

      const filteredRows = categoryLabel
        ? rows.filter((post) => {
            const tags = (post.categories || '')
              .split(',')
              .map((tag) => tag.trim().toLowerCase())
              .filter(Boolean);
            return tags.includes(categoryLabel.toLowerCase());
          })
        : rows;

      const posts = filteredRows.map((post) => ({
        ...post,
        pinned: post.pinned === 1
      }));

      const newestIndex = posts.findIndex(() => true);
      if (newestIndex >= 0) posts[newestIndex].isNewest = true;

      const pinnedIndex = posts.findIndex((post) => post.pinned);
      if (pinnedIndex >= 0) posts[pinnedIndex].isPinned = true;

      const pageTitle = categoryLabel ? categoryLabel : 'Blog';
      const heroTitle = categoryLabel ? `${categoryLabel} posts and stories.` : 'Thoughts, experiments, and improvements.';
      const heroCopy = categoryLabel
        ? `Showing posts tagged ${categoryLabel}.`
        : 'Browse posts, discover the latest updates, and read the stories behind each idea.';

      res.render('index', {
        posts,
        pageTitle,
        heroTitle,
        heroCopy
      });
    }
  );
}

passport.serializeUser((user, done) => {
  done(null, user.id);
});

passport.deserializeUser((id, done) => {
  db.get('SELECT id, google_id, display_name, email, photo_url FROM users WHERE id = ?', [id], (err, row) => {
    if (err) return done(err);
    done(null, row || false);
  });
});

passport.use(
  new GoogleStrategy(
    {
      clientID: process.env.GOOGLE_CLIENT_ID,
      clientSecret: process.env.GOOGLE_CLIENT_SECRET,
      callbackURL: process.env.GOOGLE_CALLBACK_URL || 'http://localhost:3000/auth/google/callback'
    },
    (accessToken, refreshToken, profile, done) => {
      const email = profile.emails?.[0]?.value || null;
      const photo = profile.photos?.[0]?.value || null;

      db.get('SELECT id, google_id, display_name, email, photo_url FROM users WHERE google_id = ?', [profile.id], (err, existingUser) => {
        if (err) return done(err);
        if (existingUser) {
          return done(null, existingUser);
        }

        db.run(
          'INSERT INTO users (google_id, display_name, email, photo_url) VALUES (?, ?, ?, ?)',
          [profile.id, profile.displayName || 'Google User', email, photo],
          function (insertErr) {
            if (insertErr) return done(insertErr);
            db.get('SELECT id, google_id, display_name, email, photo_url FROM users WHERE id = ?', [this.lastID], (getErr, newUser) => {
              if (getErr) return done(getErr);
              done(null, newUser);
            });
          }
        );
      });
    }
  )
);

app.use((req, res, next) => {
  res.locals.user = req.user;
  res.locals.path = req.path;
  next();
});

function seedDatabase() {
  const seedPosts = [
    {
      title: 'Welcome to my personal blog',
      summary: 'A pinned introduction to the blog with a quick overview of what to expect.',
      published_at: '2026-06-10',
      image_url: 'https://picsum.photos/seed/pinned/1000/700',
      pinned: 1,
      content: 'This is the pinned introductory post for the blog. It will always stay at the top so visitors can get oriented quickly.',
      categories: 'Introduction, Blog, Featured'
    },
    {
      title: 'Newest post: Building a landing page',
      summary: 'How I designed the blog index to feature cards, hover details, and a clean layout.',
      published_at: '2026-06-10',
      image_url: 'https://picsum.photos/seed/newest/1000/700',
      pinned: 0,
      content: 'This post explains the first step in building the blog landing page using Express, EJS, and SQLite.',
      categories: 'Design, Development, UX'
    },
    {
      title: 'Styling blog cards with hover overlays',
      summary: 'A quick look at how the blog cards reveal extra details when the user hovers over them.',
      published_at: '2026-06-08',
      image_url: 'https://picsum.photos/seed/hover/1000/700',
      pinned: 0,
      content: 'The CSS overlay adds depth and interaction to each blog card while keeping the layout clean and responsive.',
      categories: 'CSS, Interaction, Frontend'
    }
  ];

  const insert = db.prepare(`
    INSERT INTO posts (title, summary, published_at, image_url, pinned, content, categories)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `);

  seedPosts.forEach((post) => {
    insert.run(post.title, post.summary, post.published_at, post.image_url, post.pinned, post.content, post.categories || '');
  });

  insert.finalize();
}

function setupDatabase() {
  db.serialize(() => {
    db.run(`
      CREATE TABLE IF NOT EXISTS users (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        google_id TEXT UNIQUE NOT NULL,
        display_name TEXT,
        email TEXT,
        photo_url TEXT,
        created_at TEXT DEFAULT CURRENT_TIMESTAMP
      )
    `);

    db.run(`
      CREATE TABLE IF NOT EXISTS posts (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        title TEXT NOT NULL,
        summary TEXT NOT NULL,
        published_at TEXT NOT NULL,
        image_url TEXT NOT NULL,
        pinned INTEGER NOT NULL DEFAULT 0,
        content TEXT NOT NULL,
        categories TEXT NOT NULL DEFAULT ''
      )
    `, (createErr) => {
      if (createErr) {
        console.error('Database creation error:', createErr);
        return;
      }

      db.get('SELECT COUNT(*) AS count FROM posts', (countErr, row) => {
        if (countErr) {
          console.error('Database count error:', countErr);
          return;
        }

        if (row.count === 0) {
          seedDatabase();
        }
      });
    });

    db.all('PRAGMA table_info(posts)', (infoErr, columns) => {
      if (infoErr) {
        console.error('Database schema inspection error:', infoErr);
        return;
      }

      const hasCategories = columns.some((column) => column.name === 'categories');
      if (!hasCategories) {
        db.run('ALTER TABLE posts ADD COLUMN categories TEXT DEFAULT ""', (alterErr) => {
          if (alterErr) {
            console.error('Failed to add categories column:', alterErr);
          }
        });
      }
    });
  });
}

app.get('/', (req, res) => {
  renderPostsPage(res, null);
});

app.get('/category/:slug', (req, res) => {
  const categoryLabel = getCategoryLabel(req.params.slug);
  if (!categoryLabel) {
    return res.status(404).send('Category not found.');
  }
  renderPostsPage(res, categoryLabel);
});

app.get('/posts/:id', (req, res) => {
  db.get(
    'SELECT id, title, summary, published_at, image_url, content, categories FROM posts WHERE id = ?',
    [req.params.id],
    (err, post) => {
      if (err) {
        console.error('Database query error:', err);
        return res.status(500).send('Unable to load the article.');
      }
      if (!post) {
        return res.status(404).send('Article not found.');
      }

      const tags = post.categories
        ? post.categories.split(',').map((tag) => tag.trim()).filter(Boolean)
        : [];

      res.render('post', { post: { ...post, tags } });
    }
  );
});

app.get('/auth/google', passport.authenticate('google', { scope: ['profile', 'email'] }));

app.get(
  '/auth/google/callback',
  passport.authenticate('google', {
    failureRedirect: '/'
  }),
  (req, res) => {
    res.redirect('/');
  }
);

app.get('/logout', (req, res, next) => {
  req.logout((err) => {
    if (err) return next(err);
    req.session.destroy(() => {
      res.redirect('/');
    });
  });
});

setupDatabase();

// Sample art items (use your own images or replace with files in /public/images/art)
const artItems = [
  { src: 'https://picsum.photos/id/1011/1200/800', title: 'Mountain View', info: 'Oil on canvas, 2024.' },
  { src: 'https://picsum.photos/id/1025/800/1000', title: 'Sparrow', info: 'Ink and watercolor study.' },
  { src: 'https://picsum.photos/id/1043/1000/700', title: 'Coastal Light', info: 'Mixed media seascape.' },
  { src: 'https://picsum.photos/id/1069/900/900', title: 'Quiet Street', info: 'Photographic print.' },
  { src: 'https://picsum.photos/id/1074/1000/700', title: 'Abstract Study', info: 'Acrylic on panel.' }
];

app.get('/art', (req, res) => {
  res.render('art', { items: artItems });
});

app.get('/about', (req, res) => {
  res.render('about');
});

const server = app.listen(PORT, () => {
  console.log(`Blog landing page running at http://localhost:${PORT}`);
});

server.on('error', (err) => {
  if (err.code === 'EADDRINUSE') {
    console.error(`Port ${PORT} is already in use. Stop the existing process or set PORT to a different value.`);
    process.exit(1);
  }
  throw err;
});

server.on('error', (err) => {
  if (err.code === 'EADDRINUSE') {
    console.error(`Port ${PORT} is already in use. Stop the existing process or set PORT to a different value.`);
    process.exit(1);
  }
  throw err;
});
