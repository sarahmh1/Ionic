
// Import des dépendances
const express = require('express');
const cors = require('cors');
const bodyParser = require('body-parser');
const sqlite3 = require('sqlite3').verbose();
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const cron = require('node-cron');
const nodemailer = require('nodemailer');


//configuration basique
const app = express();
const PORT = process.env.PORT || 3000;

// IMPORTANT: changer cette valeur en variable d'environnement en production
const JWT_SECRET = process.env.JWT_SECRET || 'your-secret-key';


// Middlewares Express
// - CORS pour autoriser les requêtes depuis le client
// - bodyParser pour parser JSON et form-url-encoded
app.use(cors());
app.use(bodyParser.json());
app.use(bodyParser.urlencoded({ extended: true }));


// Base de données SQLite locale
// - fichier : ./events.db
// - sqlite3 gère la création si le fichier n'existe pas
const db = new sqlite3.Database('./events.db');

// Initialisation de la base de données
db.serialize(() => {
  // Table des utilisateurs
  db.run(`CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    email TEXT UNIQUE NOT NULL,
    password TEXT NOT NULL,
    type TEXT NOT NULL CHECK(type IN ('organizer', 'participant')),
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
  )`);

  // Table des événements
  db.run(`CREATE TABLE IF NOT EXISTS events (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    title TEXT NOT NULL,
    date TEXT NOT NULL,
    location TEXT NOT NULL,
    description TEXT,
    organizer_id INTEGER NOT NULL,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (organizer_id) REFERENCES users (id)
  )`);

  // Table des inscriptions
  db.run(`CREATE TABLE IF NOT EXISTS registrations (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    event_id INTEGER NOT NULL,
    user_id INTEGER NOT NULL,
    registered_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (event_id) REFERENCES events (id),
    FOREIGN KEY (user_id) REFERENCES users (id),
    UNIQUE(event_id, user_id)
  )`);

  // Table des notifications
  db.run(`CREATE TABLE IF NOT EXISTS notifications (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    event_id INTEGER NOT NULL,
    user_id INTEGER NOT NULL,
    title TEXT NOT NULL,
    message TEXT NOT NULL,
    scheduled_date TEXT NOT NULL,
    sent BOOLEAN DEFAULT FALSE,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (event_id) REFERENCES events (id),
    FOREIGN KEY (user_id) REFERENCES users (id)
  )`);
});


// Configuration du transporteur email (nodemailer)
const transporter = nodemailer.createTransport({
  service: process.env.EMAIL_SERVICE || 'gmail',
  auth: {
    user: process.env.EMAIL_USER || 'your-email@gmail.com',
    pass: process.env.EMAIL_PASS || 'your-app-password'
  }
});


// Middleware d'authentification JWT
// - Vérifie la présence d'un header Authorization: Bearer <token>
const authenticateToken = (req, res, next) => {
  const authHeader = req.headers['authorization'];
  const token = authHeader && authHeader.split(' ')[1];

  if (!token) {
    // Pas de token -> accès non autorisé
    return res.status(401).json({ message: 'Token d\'accès requis' });
  }

  // Vérification du token (asynchrone via callback)
  jwt.verify(token, JWT_SECRET, (err, user) => {
    if (err) {
      // Token invalide ou expiré
      return res.status(403).json({ message: 'Token invalide' });
    }
    // On attache le payload décodé à req.user pour les routes protégées
    req.user = user;
    next();
  });
};


// Route: POST /api/register
//  Crée un nouvel utilisateur (organizer | participant)
//  Hash le mot de passe avec bcrypt avant de le stocker
//  Retourne un JWT et l'objet user minimal (id, email, type)

app.post('/api/register', async (req, res) => {
  const { email, password, type } = req.body;

  console.log('Incoming register request:', { email, type });

  if (!email || !password || !type) {
    return res.status(400).json({ message: 'Tous les champs sont requis' });
  }

  if (!['organizer', 'participant'].includes(type)) {
    return res.status(400).json({ message: 'Type d\'utilisateur invalide' });
  }

  try {
    // Hash du mot de passe (ne stockons jamais de mot de passe en clair)
    const hashedPassword = await bcrypt.hash(password, 10);
    
    db.run(
      'INSERT INTO users (email, password, type) VALUES (?, ?, ?)',
      [email, hashedPassword, type],
      function(err) {
        if (err) {
          // Gestion d'une erreur classique : email déjà utilisé
          if (err.message.includes('UNIQUE constraint failed')) {
            return res.status(400).json({ message: 'Cet email est déjà utilisé' });
          }
          return res.status(500).json({ message: 'Erreur lors de la création du compte' });
        }

        // Création d'un token JWT minimal contenant id/email/type
        const token = jwt.sign(
          { id: this.lastID, email, type },
          JWT_SECRET,
          { expiresIn: '24h' }
        );

        // Petit debug : on récupère la ligne insérée pour confirmer le type stocké
        db.get('SELECT id, email, type, created_at FROM users WHERE id = ?', [this.lastID], (err2, row) => {
          if (err2) {
            console.error('Failed to fetch inserted user for debug:', err2);
          } else {
            console.log('Inserted user row:', row);
          }
        });

        // Réponse : token + user minimal
        res.json({
          message: 'Compte créé avec succès',
          token,
          user: { id: this.lastID, email, type }
        });
      }
    );
  } catch (error) {
    res.status(500).json({ message: 'Erreur serveur' });
  }
});


// Route: POST /api/login
//  Authentifie un utilisateur et retourne un JWT si le mot de passe est valide

app.post('/api/login', (req, res) => {
  const { email, password } = req.body;

  if (!email || !password) {
    return res.status(400).json({ message: 'Email et mot de passe requis' });
  }

  db.get(
    'SELECT * FROM users WHERE email = ?',
    [email],
    async (err, user) => {
      if (err) {
        return res.status(500).json({ message: 'Erreur serveur' });
      }

      if (!user) {
        // Ne pas divulguer si l'email existe ; message générique
        return res.status(401).json({ message: 'Email ou mot de passe incorrect' });
      }

      try {
        // Vérifier le mot de passe avec bcrypt.compare
        const validPassword = await bcrypt.compare(password, user.password);
        if (!validPassword) {
          return res.status(401).json({ message: 'Email ou mot de passe incorrect' });
        }

        // Générer un token JWT court (24h)
        const token = jwt.sign(
          { id: user.id, email: user.email, type: user.type },
          JWT_SECRET,
          { expiresIn: '24h' }
        );

        res.json({
          message: 'Connexion réussie',
          token,
          user: { id: user.id, email: user.email, type: user.type }
        });
      } catch (error) {
        res.status(500).json({ message: 'Erreur serveur' });
      }
    }
  );
});


// Route: GET /api/events
// récupère la liste de tous les événements avec le nombre de participants
app.get('/api/events', authenticateToken, (req, res) => {
  const query = `
    SELECT e.*, u.email as organizer_email,
           COUNT(r.id) as participant_count
    FROM events e
    LEFT JOIN users u ON e.organizer_id = u.id
    LEFT JOIN registrations r ON e.id = r.event_id
    GROUP BY e.id
    ORDER BY e.date ASC
  `;

  db.all(query, [], (err, events) => {
    if (err) {
      return res.status(500).json({ message: 'Erreur lors de la récupération des événements' });
    }
    res.json(events);
  });
});


// Route: POST /api/events
//  crée un nouvel événement pour l'organisateur connecté
app.post('/api/events', authenticateToken, (req, res) => {
  const { title, date, location, description } = req.body;

  if (!title || !date || !location) {
    return res.status(400).json({ message: 'Titre, date et lieu sont requis' });
  }

  if (req.user.type !== 'organizer') {
    return res.status(403).json({ message: 'Seuls les organisateurs peuvent créer des événements' });
  }

  db.run(
    'INSERT INTO events (title, date, location, description, organizer_id) VALUES (?, ?, ?, ?, ?)',
    [title, date, location, description, req.user.id],
    function(err) {
      if (err) {
        return res.status(500).json({ message: 'Erreur lors de la création de l\'événement' });
      }

      res.json({
        message: 'Événement créé avec succès',
        event: { id: this.lastID, title, date, location, description, organizer_id: req.user.id }
      });
    }
  );
});


// Route: PUT /api/events/:id
// Description: modifie un événement existant (seul l'organisateur propriétaire peut modifier)
app.put('/api/events/:id', authenticateToken, (req, res) => {
  const eventId = req.params.id;
  const { title, date, location, description } = req.body;

  if (!title || !date || !location) {
    return res.status(400).json({ message: 'Titre, date et lieu sont requis' });
  }

  db.get('SELECT * FROM events WHERE id = ?', [eventId], (err, event) => {
    if (err) {
      return res.status(500).json({ message: 'Erreur serveur' });
    }

    if (!event) {
      return res.status(404).json({ message: 'Événement non trouvé' });
    }

    if (event.organizer_id !== req.user.id) {
      return res.status(403).json({ message: 'Vous ne pouvez modifier que vos propres événements' });
    }

    db.run(
      'UPDATE events SET title = ?, date = ?, location = ?, description = ? WHERE id = ?',
      [title, date, location, description, eventId],
      function(err) {
        if (err) {
          return res.status(500).json({ message: 'Erreur lors de la modification de l\'événement' });
        }

        res.json({ message: 'Événement modifié avec succès' });
      }
    );
  });
});


// Route: DELETE /api/events/:id
// supprime un événement si l'utilisateur connecté en est l'organisateur
app.delete('/api/events/:id', authenticateToken, (req, res) => {
  const eventId = req.params.id;

  db.get('SELECT * FROM events WHERE id = ?', [eventId], (err, event) => {
    if (err) {
      return res.status(500).json({ message: 'Erreur serveur' });
    }

    if (!event) {
      return res.status(404).json({ message: 'Événement non trouvé' });
    }

    if (event.organizer_id !== req.user.id) {
      return res.status(403).json({ message: 'Vous ne pouvez supprimer que vos propres événements' });
    }

    db.run('DELETE FROM events WHERE id = ?', [eventId], function(err) {
      if (err) {
        return res.status(500).json({ message: 'Erreur lors de la suppression de l\'événement' });
      }

      // Supprimer aussi les inscriptions associées
      db.run('DELETE FROM registrations WHERE event_id = ?', [eventId]);
      db.run('DELETE FROM notifications WHERE event_id = ?', [eventId]);

      res.json({ message: 'Événement supprimé avec succès' });
    });
  });
});


// Route: POST /api/events/:id/register
//  inscris l'utilisateur (participant) à l'événement
//  vérifie que l'utilisateur est participant
//  empêche les doublons (UNIQUE constraint sur registrations)
//  planifie une notification de rappel (24h avant) pour le participant
//  crée une notification immédiate pour l'organisateur pour l'informer
app.post('/api/events/:id/register', authenticateToken, (req, res) => {
  const eventId = req.params.id;

  if (req.user.type !== 'participant') {
    return res.status(403).json({ message: 'Seuls les participants peuvent s\'inscrire aux événements' });
  }

  db.get('SELECT * FROM events WHERE id = ?', [eventId], (err, event) => {
    if (err) {
      return res.status(500).json({ message: 'Erreur serveur' });
    }

    if (!event) {
      return res.status(404).json({ message: 'Événement non trouvé' });
    }

    // Vérifier si déjà inscrit
    db.get(
      'SELECT * FROM registrations WHERE event_id = ? AND user_id = ?',
      [eventId, req.user.id],
      (err, registration) => {
        if (err) {
          return res.status(500).json({ message: 'Erreur serveur' });
        }

        if (registration) {
          return res.status(400).json({ message: 'Vous êtes déjà inscrit à cet événement' });
        }

        // S'inscrire à l'événement
        db.run(
          'INSERT INTO registrations (event_id, user_id) VALUES (?, ?)',
          [eventId, req.user.id],
          function(err) {
            if (err) {
              return res.status(500).json({ message: 'Erreur lors de l\'inscription' });
            }

            // Programmer une notification de rappel
            const eventDate = new Date(event.date);
            const reminderDate = new Date(eventDate.getTime() - (24 * 60 * 60 * 1000)); // 24h avant

            if (reminderDate > new Date()) {
              db.run(
                'INSERT INTO notifications (event_id, user_id, title, message, scheduled_date) VALUES (?, ?, ?, ?, ?)',
                [
                  eventId,
                  req.user.id,
                  'Rappel d\'événement',
                  `N'oubliez pas : ${event.title} demain à ${event.location}`,
                  reminderDate.toISOString()
                ]
              );
            }

            // Create an immediate notification for the organizer informing them
            try {
              const organizerId = event.organizer_id;
              const notifierMessage = `Le participant ${req.user.email} s'est inscrit à ${event.title}`;
              db.run(
                'INSERT INTO notifications (event_id, user_id, title, message, scheduled_date, sent) VALUES (?, ?, ?, ?, ?, ?)',
                [eventId, organizerId, 'Nouvelle inscription', notifierMessage, new Date().toISOString(), 0]
              );
            } catch (err) {
              console.error('Erreur lors de la création de la notification pour l\'organisateur:', err);
            }

            res.json({ message: 'Inscription réussie' });
          }
        );
      }
    );
  });
});


// Route: GET /api/notifications
//  retourne la liste des notifications pour l'utilisateur connecté
app.get('/api/notifications', authenticateToken, (req, res) => {
  db.all(
    'SELECT n.*, e.title as event_title FROM notifications n LEFT JOIN events e ON n.event_id = e.id WHERE n.user_id = ? ORDER BY n.created_at DESC',
    [req.user.id],
    (err, rows) => {
      if (err) {
        return res.status(500).json({ message: 'Erreur lors de la récupération des notifications' });
      }
      res.json(rows);
    }
  );
});


// Route: GET /api/notifications/unread-count
//  retourne le nombre de notifications non lues (champ `sent = FALSE`)
// Note: ici `sent` est utilisé pour indiquer "non lu"/"lu" 

app.get('/api/notifications/unread-count', authenticateToken, (req, res) => {
  db.get('SELECT COUNT(*) as count FROM notifications WHERE user_id = ? AND sent = FALSE', [req.user.id], (err, row) => {
    if (err) return res.status(500).json({ message: 'Erreur serveur' });
    res.json(row.count || 0);
  });
});


// Route: POST /api/notifications/:id/mark-read
// marque une notification comme lue (sent = TRUE)
// Vérifie que la notification appartient bien à l'utilisateur connecté
// Puis fait l'UPDATE

app.post('/api/notifications/:id/mark-read', authenticateToken, (req, res) => {
  const notifId = req.params.id;

  // Vérifier que la notification appartient bien à l'utilisateur
  db.get('SELECT * FROM notifications WHERE id = ? AND user_id = ?', [notifId, req.user.id], (err, notif) => {
    if (err) return res.status(500).json({ message: 'Erreur serveur' });
    if (!notif) return res.status(404).json({ message: 'Notification non trouvée' });

    db.run('UPDATE notifications SET sent = TRUE WHERE id = ?', [notifId], function(err) {
      if (err) return res.status(500).json({ message: 'Erreur lors de la mise à jour de la notification' });
      res.json({ message: 'Notification marquée comme lue' });
    });
  });
});


// Route: DELETE /api/events/:id/unregister
// annule l'inscription de l'utilisateur connecté pour l'événement
app.delete('/api/events/:id/unregister', authenticateToken, (req, res) => {
  const eventId = req.params.id;

  db.run(
    'DELETE FROM registrations WHERE event_id = ? AND user_id = ?',
    [eventId, req.user.id],
    function(err) {
      if (err) {
        return res.status(500).json({ message: 'Erreur lors de la désinscription' });
      }

      if (this.changes === 0) {
        return res.status(400).json({ message: 'Vous n\'êtes pas inscrit à cet événement' });
      }

      // Supprimer les notifications associées
      db.run('DELETE FROM notifications WHERE event_id = ? AND user_id = ?', [eventId, req.user.id]);

      res.json({ message: 'Désinscription réussie' });
    }
  );
});

// Route pour récupérer les événements d'un utilisateur
// Route: GET /api/my-events
//  retourne les événements associés à l'utilisateur :
//  pour un organisateur : ses événements créés
//  pour un participant : événements auxquels il est inscrit
app.get('/api/my-events', authenticateToken, (req, res) => {
  if (req.user.type === 'organizer') {
    // Événements créés par l'organisateur
    const query = `
      SELECT e.*, COUNT(r.id) as participant_count
      FROM events e
      LEFT JOIN registrations r ON e.id = r.event_id
      WHERE e.organizer_id = ?
      GROUP BY e.id
      ORDER BY e.date ASC
    `;

    db.all(query, [req.user.id], (err, events) => {
      if (err) {
        return res.status(500).json({ message: 'Erreur lors de la récupération des événements' });
      }
      res.json(events);
    });
  } else {
    // Événements auxquels le participant est inscrit
    const query = `
      SELECT e.*, u.email as organizer_email
      FROM events e
      JOIN registrations r ON e.id = r.event_id
      JOIN users u ON e.organizer_id = u.id
      WHERE r.user_id = ?
      ORDER BY e.date ASC
    `;

    db.all(query, [req.user.id], (err, events) => {
      if (err) {
        return res.status(500).json({ message: 'Erreur lors de la récupération des événements' });
      }
      res.json(events);
    });
  }
});

// Tâche cron pour envoyer les notifications
// Tâche cron (exécutée chaque jour à 09:00) : envoie les notifications programmées
cron.schedule('0 9 * * *', () => {
  console.log('Vérification des notifications à envoyer...');
  
  const now = new Date().toISOString();
  
  db.all(
    'SELECT * FROM notifications WHERE scheduled_date <= ? AND sent = FALSE',
    [now],
    (err, notifications) => {
      if (err) {
        console.error('Erreur lors de la récupération des notifications:', err);
        return;
      }

      notifications.forEach(notification => {
        // Récupérer l'email de l'utilisateur destinataire
        db.get(
          'SELECT email FROM users WHERE id = ?',
          [notification.user_id],
          (err, user) => {
            if (err || !user) {
              console.error('Erreur lors de la récupération de l\'utilisateur:', err);
              return;
            }

            console.log(`Notification envoyée à ${user.email}: ${notification.message}`);

            // Marquer comme envoyée dans la base
            db.run(
              'UPDATE notifications SET sent = TRUE WHERE id = ?',
              [notification.id]
            );
          }
        );
      });
    }
  );
});

// Route de test
app.get('/api/test', (req, res) => {
  res.json({ message: 'API fonctionne correctement' });
});

// Dev-only debug endpoint: get user by email
if (process.env.NODE_ENV !== 'production') {
  app.get('/api/debug/user', (req, res) => {
    const email = req.query.email;
    if (!email) return res.status(400).json({ message: 'email query param required' });
    db.get('SELECT id, email, type, created_at FROM users WHERE email = ?', [email], (err, row) => {
      if (err) return res.status(500).json({ message: 'Erreur serveur' });
      if (!row) return res.status(404).json({ message: 'Utilisateur introuvable' });
      res.json(row);
    });
  });
}

// Démarrage du serveur
app.listen(PORT, () => {
  // Démarrage du serveur Express
  console.log(`Serveur démarré sur le port ${PORT}`);
  console.log('Conseil: définir NODE_ENV=production et JWT_SECRET en production.');
});

// Fermeture propre de la base de données
process.on('SIGINT', () => {
  db.close((err) => {
    if (err) {
      console.error(err.message);
    }
    console.log('Connexion à la base de données fermée.');
    process.exit(0);
  });
});

