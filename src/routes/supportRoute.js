const express = require('express');
const router = express.Router();
const supportController = require('../controllers/supportController');
const authMiddleware = require('../middleware/authMiddleware');

router.post('/tickets', authMiddleware, supportController.createTicket);
router.get('/my-tickets', authMiddleware, supportController.getMyTickets);
router.patch('/tickets/:id/status', authMiddleware, supportController.updateTicketStatus);

module.exports = router;
