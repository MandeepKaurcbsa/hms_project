const express = require('express');
const router = express.Router();
const deliveryController = require('../controllers/deliveryController');
const authMiddleware = require('../middleware/authMiddleware');
const adminOnly = require('../middleware/adminMiddleware');
const upload = require('../middleware/uploadMiddleware');

const uploadExchangePhoto = (req, res, next) => {
    upload.single('photo')(req, res, (err) => {
        if (err) {
            return res.status(400).json({ success: false, message: err.message || 'Photo upload failed' });
        }
        next();
    });
};

const uploadDeliveryDocs = (req, res, next) => {
    const handler = upload.fields([
        { name: 'profile_img', maxCount: 1 },
        { name: 'aadhar_card_img', maxCount: 1 },
        { name: 'driving_license_img', maxCount: 1 }
    ]);
    handler(req, res, (err) => {
        if (err) {
            return res.status(400).json({ success: false, message: err.message || 'Image upload failed' });
        }
        next();
    });
};

router.post('/register', uploadDeliveryDocs, deliveryController.registerDeliveryBoy);
router.post('/login', deliveryController.loginDeliveryBoy);

// Admin delivery partner approval routes
router.get('/admin/requests', authMiddleware, adminOnly, deliveryController.getAllDeliveryPartners);
router.put('/admin/approve/:id', authMiddleware, adminOnly, deliveryController.approveDeliveryPartner);
router.put('/admin/reject/:id', authMiddleware, adminOnly, deliveryController.rejectDeliveryPartner);

router.get('/my-orders', authMiddleware, (req, res, next) => {
    if (req.user.role !== 'delivery') return res.status(403).json({ success: false, message: 'Forbidden' });
    next();
}, deliveryController.getMyAssignedOrders);

router.get('/available-orders', authMiddleware, (req, res, next) => {
    if (req.user.role !== 'delivery') return res.status(403).json({ success: false, message: 'Forbidden' });
    next();
}, deliveryController.getAvailableOrders);

router.put('/accept-order/:order_id', authMiddleware, (req, res, next) => {
    if (req.user.role !== 'delivery') return res.status(403).json({ success: false, message: 'Forbidden' });
    next();
}, deliveryController.acceptOrder);

router.put('/update-status/:order_id', authMiddleware, (req, res, next) => {
    if (req.user.role !== 'delivery') return res.status(403).json({ success: false, message: 'Forbidden' });
    next();
}, deliveryController.updateOrderStatus);

router.put('/verify-otp-deliver/:order_id', authMiddleware, (req, res, next) => {
    if (req.user.role !== 'delivery') return res.status(403).json({ success: false, message: 'Forbidden' });
    next();
}, deliveryController.verifyOtpAndDeliver);

router.put('/exchange-return/update/:order_id', authMiddleware, (req, res, next) => {
    if (req.user.role !== 'delivery') return res.status(403).json({ success: false, message: 'Forbidden' });
    next();
}, uploadExchangePhoto, deliveryController.updateExchangeReturnStage);

module.exports = router;
