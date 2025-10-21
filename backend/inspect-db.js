
// Objectif: lister les tables et afficher quelques lignes de chaque table

const sqlite3 = require('sqlite3').verbose();
const db = new sqlite3.Database('./events.db');

// On utilise serialize pour exécuter les requêtes séquentiellement (utile pour
// lire proprement et fermer la connexion ensuite).
db.serialize(() => {
  // 1) Lister les tables présentes
  db.all("SELECT name FROM sqlite_master WHERE type='table'", (err, rows) => {
    if (err) return console.error('Error listing tables:', err);
    console.log('Tables:', rows.map(r => r.name));
  });

  // 2) Afficher quelques utilisateurs (id, email, type)
  db.all("SELECT id,email,type,created_at FROM users LIMIT 10", (err, rows) => {
    if (err) return console.error('Error reading users:', err);
    console.log('Users:', rows);
  });

  // 3) Afficher quelques événements
  db.all("SELECT id,title,date,organizer_id FROM events LIMIT 10", (err, rows) => {
    if (err) return console.error('Error reading events:', err);
    console.log('Events:', rows);
  });

  // 4) Afficher quelques inscriptions
  db.all("SELECT id,event_id,user_id,registered_at FROM registrations LIMIT 10", (err, rows) => {
    if (err) return console.error('Error reading registrations:', err);
    console.log('Registrations:', rows);
    // Après la dernière requête on ferme la connexion
    db.close();
  });
});
