// Utilitaire CLI pour corriger le champ `type` d'un utilisateur dans la DB.


const sqlite3 = require('sqlite3').verbose();
const db = new sqlite3.Database('./events.db');

const [, , email, newType] = process.argv;
if (!email || !newType) {
  console.error('Usage: node fix-user-type.js <email> <organizer|participant>');
  process.exit(1);
}

if (!['organizer', 'participant'].includes(newType)) {
  console.error('newType must be organizer or participant');
  process.exit(1);
}

db.serialize(() => {
  // Vérifier si l'utilisateur existe
  db.get('SELECT id, email, type FROM users WHERE email = ?', [email], (err, row) => {
    if (err) return console.error('DB error', err);
    if (!row) return console.error('No user with that email');

    console.log('Before:', row);

    // Mettre à jour le type
    db.run('UPDATE users SET type = ? WHERE id = ?', [newType, row.id], function(err2) {
      if (err2) return console.error('Update error', err2);

      // Afficher l'utilisateur après la modification
      db.get('SELECT id, email, type FROM users WHERE id = ?', [row.id], (err3, updated) => {
        if (err3) return console.error('Fetch after update error', err3);
        console.log('After:', updated);
        db.close();
      });
    });
  });
});
