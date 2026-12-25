const express = require('express');
const router = express.Router();
const paymentController = require('../controllers/paymentController');
const authMiddleware = require('../middleware/authMiddleware');
const doctorOnly = require('../middleware/doctorMiddleware');
const adminOnly = require('../middleware/adminMiddleware');
const upload = require('../middleware/uploadMiddleware');

const uploadUserExchangePhoto = (req, res, next) => {
    const contentType = req.headers['content-type'] || '';
    if (contentType.includes('multipart/form-data')) {
        return upload.single('user_photo')(req, res, (err) => {
            if (err) {
                return res.status(400).json({ success: false, message: err.message || 'Photo upload failed' });
            }
            next();
        });
    }
    next();
};

router.get('/coupon-eligibility', authMiddleware, paymentController.getCouponEligibility);
router.get('/coupons', authMiddleware, paymentController.getMyCoupons);
router.post('/create-order', authMiddleware, paymentController.createOrder);
router.post('/verify-payment', authMiddleware, paymentController.verifyPayment);
router.post('/place-cod-order', authMiddleware, paymentController.placeCodOrder);
router.post('/verify-appointment-payment', authMiddleware, paymentController.verifyAppointmentPayment);
router.post('/pay-appointment-direct', authMiddleware, paymentController.payAppointmentDirect);
router.post('/refund-appointment/:id', authMiddleware, doctorOnly, paymentController.processDoctorRefund);
router.put('/refund-appointment/:id', authMiddleware, doctorOnly, paymentController.processDoctorRefund);
router.get('/my-orders', authMiddleware, paymentController.getMyOrders);
router.delete('/my-orders/:id', authMiddleware, paymentController.deleteOrder);
router.get('/all-orders', authMiddleware, paymentController.getAllOrders);
router.put('/assign-delivery/:id', authMiddleware, adminOnly, paymentController.assignDeliveryPartner);
router.put('/update-order-status/:id', authMiddleware, paymentController.updateOrderStatus);
router.post('/order-review/:id', authMiddleware, paymentController.submitOrderItemReview);
router.post('/order-exchange/:id', authMiddleware, uploadUserExchangePhoto, paymentController.requestOrderExchangeReturn);

module.exports = router;
