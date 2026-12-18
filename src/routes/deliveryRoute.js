const express = require('express');
const router = express.Router();
const deliveryController = require('../controllers/deliveryController');
const authMiddleware = require('../middleware/authMiddleware');
const adminOnly = require('../middleware/adminMiddleware');

router.post('/register', deliveryController.registerDeliveryBoy);
router.post('/login', deliveryController.loginDeliveryBoy);

// Admin delivery partner approval routes
router.get('/admin/requests', authMiddleware, adminOnly, deliveryController.getAllDeliveryPartners);
router.put('/admin/approve/:id', authMiddleware, adminOnly, deliveryController.approveDeliveryPartner);
router.put('/admin/reject/:id', authMiddleware, adminOnly, deliveryController.rejectDeliveryPartner);

router.get('/my-orders', authMiddleware, (req, res, next) => {
    if (req.user.role !== 'delivery') return res.status(403).json({ success: false, message: 'Forbidden' });
    next();
}, deliveryController.getMyAssignedOrders);

router.put('/update-status/:order_id', authMiddleware, (req, res, next) => {
    if (req.user.role !== 'delivery') return res.status(403).json({ success: false, message: 'Forbidden' });
    next();
}, deliveryController.updateOrderStatus);

router.put('/verify-otp-deliver/:order_id', authMiddleware, (req, res, next) => {
    if (req.user.role !== 'delivery') return res.status(403).json({ success: false, message: 'Forbidden' });
    next();
}, deliveryController.verifyOtpAndDeliver);

module.exports = router;
