# Ramadan 2027 : avance, devis et contrat

Validé le 24 décembre 2026.

## But

Le gérant traite une demande Ramadan comme une réservation principale : aucune date n'est bloquée sans avance, et il peut imprimer le devis et le contrat.

## Parcours

| Étape | Statut | Calendriers |
| --- | --- | --- |
| Demande reçue | En attente | Jaune |
| Avance saisie | Confirmée | Toujours jaune |
| Bouton « Accepter / réserver » | Acceptée | Rouge, dans les deux calendriers |
| Retour en arrière | Confirmée ou En attente | Jaune ; prix et avance conservés |
| Refus | Refusée | Créneaux libres |

## Ce qui est construit

- Sections, dans l'ordre : En attente, Confirmées, Acceptées, Refusées, Toutes.
- Liste d'attente, comme pour les réservations principales : ordre d'arrivée par créneau, nom de celui qui a la date, confirmation bloquée tant que la date est prise, prochaine demande annoncée sur la réservation acceptée. Si un autre client a déjà payé une avance pour la même date, c'est signalé.
- Numéros de dossier dans l'ordre : RAM-0001, RAM-0002… Les numéros déjà donnés ne changent pas.
- Une fiche ouverte avant une autre modification ne peut pas l'écraser.
- « Confirmer » ouvre une fiche en français et en arabe : dates, coordonnées, type d'événement, besoins techniques, prix total, avance, reste à payer, notes privées.
- La confirmation est refusée sans avance (0 ou vide), par l'écran et par le serveur. La demande reste alors en attente.
- Une demande en attente peut être modifiée et enregistrée sans être confirmée.
- Un seul prix, une seule avance, un seul devis et un seul contrat par demande, avec toutes ses dates.
- Le prix est saisi par le gérant : il n'y a pas de tarif Ramadan.
- Devis PDF et contrat : même présentation que pour les réservations principales. Le devis porte la mention « Spécial Ramadan 2027 ». Le contrat arabe liste chaque date et sa période.
- Disponible dans le tableau de bord et sur `/admin-ramadan-2027`.
- Les demandes acceptées avant cette version gardent leurs dates, avec la mention « Avance à compléter ».

## Contraintes

- Aucune donnée effacée : seulement des colonnes ajoutées à `ramadan_requests`.
- Les contrats Ramadan sont rangés sous leur propre clé, sans toucher à ceux des réservations principales.
- Les devis et contrats des réservations principales ne changent pas.
- Une session Ramadan n'ouvre toujours pas les réservations principales, ni leurs devis et contrats.

## Hors périmètre

Paiement en ligne, historique de plusieurs versements, tarif automatique, options et prestations supplémentaires : à la demande du propriétaire, elles n'apparaissent ni dans la fiche, ni sur la carte, ni sur le devis Ramadan.

## Approches

1. **Ajouter le paiement aux demandes Ramadan** (retenue) : garde la page actuelle, les dates multiples et la période « Fin d'après-midi ».
2. Copier chaque demande acceptée dans les réservations principales : une réservation n'y a qu'une date et deux créneaux, donc plusieurs dossiers et devis pour un même client.
