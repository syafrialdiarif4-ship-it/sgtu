const express = require('express');
const bodyParser = require('body-parser');
const session = require('express-session');
const path = require('path');
const sqlite3 = require('sqlite3').verbose();
const bcrypt = require('bcryptjs');
const multer = require('multer');
const moment = require('moment');

const app = express();
const PORT = process.env.PORT || 3000;

// Database setup
const db = new sqlite3.Database('./database.db');

// Middleware
app.use(bodyParser.urlencoded({ extended: true }));
app.use(bodyParser.json());
app.use(express.static('public'));
app.use('/uploads', express.static('uploads'));

// Session configuration
app.use(session({
    secret: 'sgtu-facility-system-2024',
    resave: false,
    saveUninitialized: false,
    cookie: { secure: false }
}));

// View engine
app.set('view engine', 'ejs');
app.set('views', path.join(__dirname, 'views'));

// File upload configuration
const storage = multer.diskStorage({
    destination: function (req, file, cb) {
        cb(null, 'uploads/')
    },
    filename: function (req, file, cb) {
        cb(null, Date.now() + '-' + file.originalname)
    }
});
const upload = multer({ storage: storage });

// Initialize database tables
db.serialize(() => {
    // Users table
    db.run(`CREATE TABLE IF NOT EXISTS users (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        username TEXT UNIQUE,
        password TEXT,
        role TEXT DEFAULT 'user',
        full_name TEXT,
        email TEXT,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    )`);

    // Facilities table
    db.run(`CREATE TABLE IF NOT EXISTS facilities (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        name TEXT NOT NULL,
        type TEXT NOT NULL,
        location TEXT NOT NULL,
        capacity INTEGER,
        description TEXT,
        status TEXT DEFAULT 'available',
        image_path TEXT,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
    )`);

    // Bookings table
    db.run(`CREATE TABLE IF NOT EXISTS bookings (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        facility_id INTEGER,
        user_id INTEGER,
        booking_date DATE,
        start_time TIME,
        end_time TIME,
        purpose TEXT,
        status TEXT DEFAULT 'pending',
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        FOREIGN KEY (facility_id) REFERENCES facilities (id),
        FOREIGN KEY (user_id) REFERENCES users (id)
    )`);

    // Create default admin user
    const adminPassword = bcrypt.hashSync('admin123', 10);
    db.run(`INSERT OR IGNORE INTO users (username, password, role, full_name, email) 
            VALUES ('admin', ?, 'admin', 'Administrator', 'admin@sgtu.ac.id')`, [adminPassword]);

    // Insert sample facilities
    const sampleFacilities = [
        ['Ruang Kuliah A1', 'Ruang Kuliah', 'Gedung A Lantai 1', 50, 'Ruang kuliah dengan proyektor dan AC', 'available'],
        ['Laboratorium Komputer 1', 'Laboratorium', 'Gedung B Lantai 2', 30, 'Lab komputer dengan 30 unit PC', 'available'],
        ['Auditorium Utama', 'Auditorium', 'Gedung C', 200, 'Auditorium untuk acara besar', 'available'],
        ['Perpustakaan Digital', 'Perpustakaan', 'Gedung D Lantai 1', 100, 'Perpustakaan dengan akses digital', 'available']
    ];

    sampleFacilities.forEach(facility => {
        db.run(`INSERT OR IGNORE INTO facilities (name, type, location, capacity, description, status) 
                VALUES (?, ?, ?, ?, ?, ?)`, facility);
    });
});

// Authentication middleware
function requireAuth(req, res, next) {
    if (req.session.userId) {
        next();
    } else {
        res.redirect('/login');
    }
}

function requireAdmin(req, res, next) {
    if (req.session.userId && req.session.role === 'admin') {
        next();
    } else {
        res.status(403).send('Access denied');
    }
}

// Routes
app.get('/', (req, res) => {
    res.render('index', { user: req.session });
});

app.get('/login', (req, res) => {
    res.render('login', { error: null });
});

app.post('/login', (req, res) => {
    const { username, password } = req.body;
    
    db.get('SELECT * FROM users WHERE username = ?', [username], (err, user) => {
        if (err || !user || !bcrypt.compareSync(password, user.password)) {
            return res.render('login', { error: 'Username atau password salah' });
        }
        
        req.session.userId = user.id;
        req.session.username = user.username;
        req.session.role = user.role;
        req.session.fullName = user.full_name;
        
        res.redirect('/dashboard');
    });
});

app.get('/register', (req, res) => {
    res.render('register', { error: null });
});

app.post('/register', (req, res) => {
    const { username, password, fullName, email } = req.body;
    const hashedPassword = bcrypt.hashSync(password, 10);
    
    db.run('INSERT INTO users (username, password, full_name, email) VALUES (?, ?, ?, ?)',
        [username, hashedPassword, fullName, email], function(err) {
            if (err) {
                return res.render('register', { error: 'Username sudah digunakan' });
            }
            res.redirect('/login');
        });
});

app.get('/dashboard', requireAuth, (req, res) => {
    db.all('SELECT * FROM facilities ORDER BY created_at DESC', (err, facilities) => {
        db.all(`SELECT b.*, f.name as facility_name, u.full_name as user_name 
                FROM bookings b 
                JOIN facilities f ON b.facility_id = f.id 
                JOIN users u ON b.user_id = u.id 
                ORDER BY b.created_at DESC LIMIT 5`, (err, recentBookings) => {
            res.render('dashboard', { 
                user: req.session, 
                facilities: facilities || [],
                recentBookings: recentBookings || [],
                moment: moment
            });
        });
    });
});

app.get('/facilities', requireAuth, (req, res) => {
    db.all('SELECT * FROM facilities ORDER BY name', (err, facilities) => {
        res.render('facilities', { user: req.session, facilities: facilities || [] });
    });
});

app.get('/bookings', requireAuth, (req, res) => {
    const query = req.session.role === 'admin' 
        ? `SELECT b.*, f.name as facility_name, u.full_name as user_name 
           FROM bookings b 
           JOIN facilities f ON b.facility_id = f.id 
           JOIN users u ON b.user_id = u.id 
           ORDER BY b.created_at DESC`
        : `SELECT b.*, f.name as facility_name 
           FROM bookings b 
           JOIN facilities f ON b.facility_id = f.id 
           WHERE b.user_id = ? 
           ORDER BY b.created_at DESC`;
    
    const params = req.session.role === 'admin' ? [] : [req.session.userId];
    
    db.all(query, params, (err, bookings) => {
        res.render('bookings', { 
            user: req.session, 
            bookings: bookings || [],
            moment: moment
        });
    });
});

app.get('/book/:id', requireAuth, (req, res) => {
    db.get('SELECT * FROM facilities WHERE id = ?', [req.params.id], (err, facility) => {
        if (!facility) {
            return res.redirect('/facilities');
        }
        res.render('book', { user: req.session, facility: facility });
    });
});

app.post('/book/:id', requireAuth, (req, res) => {
    const { bookingDate, startTime, endTime, purpose } = req.body;
    
    db.run(`INSERT INTO bookings (facility_id, user_id, booking_date, start_time, end_time, purpose) 
            VALUES (?, ?, ?, ?, ?, ?)`,
        [req.params.id, req.session.userId, bookingDate, startTime, endTime, purpose], 
        function(err) {
            if (err) {
                console.error(err);
                return res.redirect('/facilities');
            }
            res.redirect('/bookings');
        });
});

// Admin routes
app.get('/admin', requireAdmin, (req, res) => {
    res.render('admin/index', { user: req.session });
});

app.get('/admin/facilities', requireAdmin, (req, res) => {
    db.all('SELECT * FROM facilities ORDER BY created_at DESC', (err, facilities) => {
        res.render('admin/facilities', { user: req.session, facilities: facilities || [] });
    });
});

app.get('/admin/facilities/add', requireAdmin, (req, res) => {
    res.render('admin/add-facility', { user: req.session });
});

app.post('/admin/facilities/add', requireAdmin, upload.single('image'), (req, res) => {
    const { name, type, location, capacity, description } = req.body;
    const imagePath = req.file ? req.file.filename : null;
    
    db.run(`INSERT INTO facilities (name, type, location, capacity, description, image_path) 
            VALUES (?, ?, ?, ?, ?, ?)`,
        [name, type, location, capacity, description, imagePath], 
        function(err) {
            if (err) {
                console.error(err);
            }
            res.redirect('/admin/facilities');
        });
});

app.get('/admin/bookings', requireAdmin, (req, res) => {
    db.all(`SELECT b.*, f.name as facility_name, u.full_name as user_name 
            FROM bookings b 
            JOIN facilities f ON b.facility_id = f.id 
            JOIN users u ON b.user_id = u.id 
            ORDER BY b.created_at DESC`, (err, bookings) => {
        res.render('admin/bookings', { 
            user: req.session, 
            bookings: bookings || [],
            moment: moment
        });
    });
});

app.post('/admin/bookings/:id/approve', requireAdmin, (req, res) => {
    db.run('UPDATE bookings SET status = ? WHERE id = ?', ['approved', req.params.id], (err) => {
        res.redirect('/admin/bookings');
    });
});

app.post('/admin/bookings/:id/reject', requireAdmin, (req, res) => {
    db.run('UPDATE bookings SET status = ? WHERE id = ?', ['rejected', req.params.id], (err) => {
        res.redirect('/admin/bookings');
    });
});

app.get('/logout', (req, res) => {
    req.session.destroy();
    res.redirect('/');
});

// Start server
const PORT = process.env.PORT || 3000;
app.listen(PORT, '0.0.0.0', () => {
    console.log(`Server berjalan di port ${PORT}`);
    console.log('Login admin: username=admin, password=admin123');
    console.log('Environment:', process.env.NODE_ENV || 'development');
});