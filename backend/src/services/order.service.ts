import { PrismaClient } from '@prisma/client';
import { Order, OrderItem, CreateOrderRequest, OrderSummary, OrderStatus } from '../types/order';
import { CreateOrderFromCartRequest } from '../types/cart';
import { PaymentDetails, PaymentStatus } from '../types/payment';
import { AppError } from '../middleware/joi-validation';
import { cartService } from './cart.service';

const prisma = new PrismaClient();

export class OrderService {
  /**
   * Transform Prisma order to our Order interface
   */
  private transformOrder(prismaOrder: any): Order {
    return {
      ...prismaOrder,
      subtotal: parseFloat(prismaOrder.subtotal.toString()),
      shippingCost: parseFloat(prismaOrder.shippingCost.toString()),
      taxAmount: parseFloat(prismaOrder.taxAmount.toString()),
      totalAmount: parseFloat(prismaOrder.totalAmount.toString()),
      items: prismaOrder.items ? prismaOrder.items.map((item: any) => ({
        ...item,
        unitPrice: parseFloat(item.unitPrice.toString()),
        totalPrice: parseFloat(item.totalPrice.toString())
      })) : []
    };
  }

  /**
   * Convert undefined to null for Prisma compatibility
   */
  private toNullable<T>(value: T | undefined): T | null {
    return value === undefined ? null : value;
  }
  /**
   * Generate unique order number
   */
  private generateOrderNumber(): string {
    const timestamp = Date.now().toString();
    const random = Math.random().toString(36).substring(2, 8).toUpperCase();
    return `WO-${timestamp.slice(-6)}-${random}`;
  }

  /**
   * Calculate tax amount (simplified - in real app would use tax service)
   */
  private calculateTax(subtotal: number, shippingAddress: any): number {
    // Simplified tax calculation - 10% for US, 20% for EU, 0% for others
    const taxRates: { [key: string]: number } = {
      'US': 0.10,
      'GB': 0.20,
      'DE': 0.19,
      'FR': 0.20,
      'IT': 0.22,
      'ES': 0.21
    };
    
    const rate = taxRates[shippingAddress.country] || 0;
    return subtotal * rate;
  }

  /**
   * Calculate shipping cost (simplified)
   */
  private calculateShipping(items: any[], shippingAddress: any): number {
    const baseShipping = 15.00;
    const itemCount = items.reduce((sum, item) => sum + item.quantity, 0);
    const weightMultiplier = itemCount * 2.50; // $2.50 per bottle
    
    // International shipping surcharge
    const internationalSurcharge = shippingAddress.country !== 'US' ? 25.00 : 0;
    
    return baseShipping + weightMultiplier + internationalSurcharge;
  }

  /**
   * Create order from cart
   */
  async createOrderFromCart(
    userId: string,
    request: CreateOrderFromCartRequest
  ): Promise<Order> {
    const { shippingAddressId, billingAddressId, notes } = request;

    // Get user's cart
    const cart = await cartService.getOrCreateCart(userId);
    
    if (!cart.items || cart.items.length === 0) {
      throw new AppError('Cart is empty', 400);
    }

    // Verify shipping address belongs to user
    const shippingAddress = await prisma.address.findFirst({
      where: { id: shippingAddressId, userId }
    });

    if (!shippingAddress) {
      throw new AppError('Invalid shipping address', 400);
    }

    // Verify billing address if provided
    if (billingAddressId) {
      const billingAddress = await prisma.address.findFirst({
        where: { id: billingAddressId, userId }
      });

      if (!billingAddress) {
        throw new AppError('Invalid billing address', 400);
      }
    }

    // Calculate order totals
    let subtotal = 0;
    const orderItems: Array<{
      wineId: string;
      quantity: number;
      unitPrice: number;
      totalPrice: number;
      currency: string;
    }> = [];

    for (const cartItem of cart.items) {
      const price = cartItem.wine?.prices.find(p => p.currency === 'USD');
      if (!price) {
        throw new AppError(`Price not found for wine ${cartItem.wineId}`, 400);
      }

      const unitPrice = parseFloat(price.price.toString());
      const totalPrice = unitPrice * cartItem.quantity;
      subtotal += totalPrice;

      orderItems.push({
        wineId: cartItem.wineId,
        quantity: cartItem.quantity,
        unitPrice,
        totalPrice,
        currency: 'USD'
      });
    }

    const shippingCost = this.calculateShipping(cart.items, shippingAddress);
    const taxAmount = this.calculateTax(subtotal, shippingAddress);
    const totalAmount = subtotal + shippingCost + taxAmount;

    // Create order in transaction
    const order = await prisma.$transaction(async (tx) => {
      // Create order
      const newOrder = await tx.order.create({
        data: {
          userId,
          orderNumber: this.generateOrderNumber(),
          status: OrderStatus.PENDING,
          subtotal,
          shippingCost,
          taxAmount,
          totalAmount,
          currency: 'USD',
          shippingAddressId,
          billingAddressId: this.toNullable(billingAddressId),
          notes: this.toNullable(notes),
          items: {
            create: orderItems
          }
        },
        include: {
          items: {
            include: {
              wine: {
                include: {
                  images: {
                    where: { isPrimary: true },
                    take: 1
                  }
                }
              }
            }
          },
          user: {
            select: {
              id: true,
              email: true,
              firstName: true,
              lastName: true
            }
          },
          shippingAddress: true
        }
      });

      // Reserve inventory
      for (const item of orderItems) {
        await tx.wineInventory.updateMany({
          where: { wineId: item.wineId },
          data: {
            reservedQty: {
              increment: item.quantity
            }
          }
        });
      }

      // Clear cart
      await tx.cartItem.deleteMany({
        where: { cartId: cart.id }
      });

      return newOrder;
    });

    return this.transformOrder(order);
  }

  /**
   * Create order directly (without cart)
   */
  async createOrder(
    userId: string,
    request: CreateOrderRequest
  ): Promise<Order> {
    const { items, shippingAddressId, billingAddressId, notes } = request;

    if (!items || items.length === 0) {
      throw new AppError('Order items are required', 400);
    }

    // Verify shipping address
    const shippingAddress = await prisma.address.findFirst({
      where: { id: shippingAddressId, userId }
    });

    if (!shippingAddress) {
      throw new AppError('Invalid shipping address', 400);
    }

    // Verify billing address if provided
    if (billingAddressId) {
      const billingAddress = await prisma.address.findFirst({
        where: { id: billingAddressId, userId }
      });

      if (!billingAddress) {
        throw new AppError('Invalid billing address', 400);
      }
    }

    // Validate items and calculate totals
    let subtotal = 0;
    const orderItems: Array<{
      wineId: string;
      quantity: number;
      unitPrice: number;
      totalPrice: number;
      currency: string;
    }> = [];

    for (const item of items) {
      const wine = await prisma.wine.findFirst({
        where: { id: item.wineId, isActive: true },
        include: {
          prices: {
            where: { currency: 'USD', isActive: true }
          },
          inventory: true
        }
      });

      if (!wine) {
        throw new AppError(`Wine not found: ${item.wineId}`, 404);
      }

      const price = wine.prices[0];
      if (!price) {
        throw new AppError(`Price not found for wine ${item.wineId}`, 400);
      }

      // Check inventory
      const totalInventory = wine.inventory.reduce(
        (sum, inv) => sum + inv.quantity - inv.reservedQty, 
        0
      );
      if (totalInventory < item.quantity) {
        throw new AppError(`Insufficient inventory for wine ${wine.name}`, 400);
      }

      const unitPrice = parseFloat(price.price.toString());
      const totalPrice = unitPrice * item.quantity;
      subtotal += totalPrice;

      orderItems.push({
        wineId: item.wineId,
        quantity: item.quantity,
        unitPrice,
        totalPrice,
        currency: 'USD'
      });
    }

    const shippingCost = this.calculateShipping(items, shippingAddress);
    const taxAmount = this.calculateTax(subtotal, shippingAddress);
    const totalAmount = subtotal + shippingCost + taxAmount;

    // Create order in transaction
    const order = await prisma.$transaction(async (tx) => {
      const newOrder = await tx.order.create({
        data: {
          userId,
          orderNumber: this.generateOrderNumber(),
          status: OrderStatus.PENDING,
          subtotal,
          shippingCost,
          taxAmount,
          totalAmount,
          currency: 'USD',
          shippingAddressId,
          billingAddressId: this.toNullable(billingAddressId),
          notes: this.toNullable(notes),
          items: {
            create: orderItems
          }
        },
        include: {
          items: {
            include: {
              wine: {
                include: {
                  images: {
                    where: { isPrimary: true },
                    take: 1
                  }
                }
              }
            }
          },
          user: {
            select: {
              id: true,
              email: true,
              firstName: true,
              lastName: true
            }
          },
          shippingAddress: true
        }
      });

      // Reserve inventory
      for (const item of orderItems) {
        await tx.wineInventory.updateMany({
          where: { wineId: item.wineId },
          data: {
            reservedQty: {
              increment: item.quantity
            }
          }
        });
      }

      return newOrder;
    });

    return this.transformOrder(order);
  }

  /**
   * Get order by ID
   */
  async getOrderById(orderId: string, userId?: string): Promise<Order> {
    const whereClause: any = { id: orderId };
    if (userId) {
      whereClause.userId = userId;
    }

    const order = await prisma.order.findFirst({
      where: whereClause,
      include: {
        items: {
          include: {
            wine: {
              include: {
                images: {
                  where: { isPrimary: true },
                  take: 1
                }
              }
            }
          }
        },
        user: {
          select: {
            id: true,
            email: true,
            firstName: true,
            lastName: true
          }
        },
        shippingAddress: true,
        payments: true,
        shipping: true
      }
    });

    if (!order) {
      throw new AppError('Order not found', 404);
    }

    return this.transformOrder(order);
  }

  /**
   * Get user orders with pagination
   */
  async getUserOrders(
    userId: string,
    page: number = 1,
    limit: number = 10
  ): Promise<{ orders: OrderSummary[]; total: number; pages: number }> {
    const skip = (page - 1) * limit;

    const [orders, total] = await Promise.all([
      prisma.order.findMany({
        where: { userId },
        include: {
          items: true
        },
        orderBy: { createdAt: 'desc' },
        skip,
        take: limit
      }),
      prisma.order.count({
        where: { userId }
      })
    ]);

    const orderSummaries: OrderSummary[] = orders.map(order => ({
      id: order.id,
      orderNumber: order.orderNumber,
      status: order.status as OrderStatus,
      totalAmount: parseFloat(order.totalAmount.toString()),
      currency: order.currency,
      createdAt: order.createdAt,
      itemCount: order.items.reduce((sum, item) => sum + item.quantity, 0)
    }));

    return {
      orders: orderSummaries,
      total,
      pages: Math.ceil(total / limit)
    };
  }

  /**
   * Update order status
   */
  async updateOrderStatus(orderId: string, status: OrderStatus): Promise<Order> {
    const order = await prisma.order.update({
      where: { id: orderId },
      data: { status },
      include: {
        items: {
          include: {
            wine: {
              include: {
                images: {
                  where: { isPrimary: true },
                  take: 1
                }
              }
            }
          }
        },
        user: {
          select: {
            id: true,
            email: true,
            firstName: true,
            lastName: true
          }
        },
        shippingAddress: true,
        payments: true,
        shipping: true
      }
    });

    return this.transformOrder(order);
  }

  /**
   * Cancel order
   */
  async cancelOrder(orderId: string, userId?: string): Promise<Order> {
    const whereClause: any = { id: orderId };
    if (userId) {
      whereClause.userId = userId;
    }

    const order = await prisma.order.findFirst({
      where: whereClause,
      include: { items: true }
    });

    if (!order) {
      throw new AppError('Order not found', 404);
    }

    if (order.status !== OrderStatus.PENDING && order.status !== OrderStatus.CONFIRMED) {
      throw new AppError('Order cannot be cancelled', 400);
    }

    // Cancel order and release inventory in transaction
    const cancelledOrder = await prisma.$transaction(async (tx) => {
      // Release reserved inventory
      for (const item of order.items) {
        await tx.wineInventory.updateMany({
          where: { wineId: item.wineId },
          data: {
            reservedQty: {
              decrement: item.quantity
            }
          }
        });
      }

      // Update order status
      return await tx.order.update({
        where: { id: orderId },
        data: { status: OrderStatus.CANCELLED },
        include: {
          items: {
            include: {
              wine: {
                include: {
                  images: {
                    where: { isPrimary: true },
                    take: 1
                  }
                }
              }
            }
          },
          user: {
            select: {
              id: true,
              email: true,
              firstName: true,
              lastName: true
            }
          },
          shippingAddress: true,
          payments: true,
          shipping: true
        }
      });
    });

    return this.transformOrder(cancelledOrder);
  }

  /**
   * Update order payment details
   */
  async updateOrderPayment(orderId: string, paymentDetails: Partial<PaymentDetails>): Promise<void> {
    // Find existing payment for this order
    const existingPayment = await prisma.payment.findFirst({
      where: { orderId }
    })

    if (existingPayment) {
      await prisma.payment.update({
        where: { id: existingPayment.id },
        data: {
          method: paymentDetails.method?.toUpperCase() as any,
          currency: paymentDetails.currency || existingPayment.currency,
          amount: paymentDetails.amount || existingPayment.amount,
          cryptoAmount: paymentDetails.cryptoAmount || null,
          cryptoCurrency: paymentDetails.cryptoCurrency || null,
          status: paymentDetails.status?.toUpperCase() as any,
          transactionId: paymentDetails.transactionId || null,
          transactionHash: paymentDetails.transactionHash || null,
          paymentAddress: paymentDetails.paymentAddress || null,
          expiresAt: paymentDetails.expiresAt || null,
          updatedAt: new Date()
        }
      })
    } else {
      await prisma.payment.create({
        data: {
          orderId,
          method: paymentDetails.method!.toUpperCase() as any,
          currency: paymentDetails.currency!,
          amount: paymentDetails.amount!,
          cryptoAmount: paymentDetails.cryptoAmount || null,
          cryptoCurrency: paymentDetails.cryptoCurrency || null,
          status: paymentDetails.status!.toUpperCase() as any,
          transactionId: paymentDetails.transactionId || null,
          transactionHash: paymentDetails.transactionHash || null,
          paymentAddress: paymentDetails.paymentAddress || null,
          expiresAt: paymentDetails.expiresAt || null
        }
      })
    }
  }

  /**
   * Update order payment status
   */
  async updateOrderPaymentStatus(orderId: string, statusUpdate: { status: string; transactionHash?: string }): Promise<void> {
    const payment = await prisma.payment.findFirst({
      where: { orderId }
    });

    if (!payment) {
      throw new AppError('Payment not found for order', 404);
    }

    await prisma.payment.update({
      where: { id: payment.id },
      data: {
        status: statusUpdate.status.toUpperCase() as any,
        transactionHash: statusUpdate.transactionHash || payment.transactionHash,
        updatedAt: new Date()
      }
    });

    // Update order status based on payment status
    if (statusUpdate.status === 'completed') {
      await this.updateOrderStatus(orderId, OrderStatus.CONFIRMED);
    } else if (statusUpdate.status === 'failed' || statusUpdate.status === 'expired') {
      await this.updateOrderStatus(orderId, OrderStatus.CANCELLED);
    }
  }
}

export const orderService = new OrderService();