import { PrismaClient } from '@prisma/client';
import { Cart, CartItem, AddToCartRequest, UpdateCartItemRequest, CartSummary } from '../types/cart';
import { AppError } from '../middleware/joi-validation';

const prisma = new PrismaClient();

export class CartService {
  /**
   * Transform Prisma cart item to our CartItem interface
   */
  private transformCartItem(prismaCartItem: any): CartItem {
    return {
      ...prismaCartItem,
      wine: prismaCartItem.wine ? {
        ...prismaCartItem.wine,
        prices: prismaCartItem.wine.prices.map((p: any) => ({
          currency: p.currency,
          price: parseFloat(p.price.toString())
        })),
        images: prismaCartItem.wine.images.map((img: any) => ({
          url: img.url,
          altText: img.altText || undefined,
          isPrimary: img.isPrimary
        }))
      } : undefined
    };
  }

  /**
   * Transform Prisma cart to our Cart interface
   */
  private transformCart(prismaCart: any): Cart {
    return {
      ...prismaCart,
      items: prismaCart.items ? prismaCart.items.map((item: any) => this.transformCartItem(item)) : []
    };
  }
  /**
   * Get or create cart for user or session
   */
  async getOrCreateCart(userId?: string, sessionId?: string): Promise<Cart> {
    if (!userId && !sessionId) {
      throw new AppError('Either userId or sessionId must be provided', 400);
    }

    let cart = await prisma.cart.findFirst({
      where: userId ? { userId } : { sessionId: sessionId || null },
      include: {
        items: {
          include: {
            wine: {
              include: {
                images: {
                  where: { isPrimary: true },
                  take: 1
                },
                prices: {
                  where: { isActive: true }
                },
                inventory: true
              }
            }
          }
        }
      }
    });

    if (!cart) {
      cart = await prisma.cart.create({
        data: {
          userId: userId || null,
          sessionId: sessionId || null
        },
        include: {
          items: {
            include: {
              wine: {
                include: {
                  images: {
                    where: { isPrimary: true },
                    take: 1
                  },
                  prices: {
                    where: { isActive: true }
                  },
                  inventory: true
                }
              }
            }
          }
        }
      });
    }

    return this.transformCart(cart);
  }

  /**
   * Add item to cart
   */
  async addToCart(
    cartId: string,
    request: AddToCartRequest
  ): Promise<CartItem> {
    const { wineId, quantity } = request;

    // Check if wine exists and is active
    const wine = await prisma.wine.findFirst({
      where: { id: wineId, isActive: true },
      include: {
        inventory: true
      }
    });

    if (!wine) {
      throw new AppError('Wine not found or not available', 404);
    }

    // Check inventory
    const totalInventory = wine.inventory.reduce((sum, inv) => sum + inv.quantity - inv.reservedQty, 0);
    if (totalInventory < quantity) {
      throw new AppError('Insufficient inventory', 400);
    }

    // Check if item already exists in cart
    const existingItem = await prisma.cartItem.findUnique({
      where: {
        cartId_wineId: {
          cartId,
          wineId
        }
      }
    });

    let cartItem: CartItem;

    if (existingItem) {
      // Update existing item
      const newQuantity = existingItem.quantity + quantity;
      if (totalInventory < newQuantity) {
        throw new AppError('Insufficient inventory for requested quantity', 400);
      }

      const updatedCartItem = await prisma.cartItem.update({
        where: { id: existingItem.id },
        data: { quantity: newQuantity },
        include: {
          wine: {
            include: {
              images: {
                where: { isPrimary: true },
                take: 1
              },
              prices: {
                where: { isActive: true }
              },
              inventory: true
            }
          }
        }
      });

      return this.transformCartItem(updatedCartItem);
    } else {
      // Create new item
      const newCartItem = await prisma.cartItem.create({
        data: {
          cartId,
          wineId,
          quantity
        },
        include: {
          wine: {
            include: {
              images: {
                where: { isPrimary: true },
                take: 1
              },
              prices: {
                where: { isActive: true }
              },
              inventory: true
            }
          }
        }
      });

      return this.transformCartItem(newCartItem);
    }
  }

  /**
   * Update cart item quantity
   */
  async updateCartItem(
    cartId: string,
    wineId: string,
    request: UpdateCartItemRequest
  ): Promise<CartItem> {
    const { quantity } = request;

    if (quantity <= 0) {
      throw new AppError('Quantity must be greater than 0', 400);
    }

    // Check if item exists in cart
    const existingItem = await prisma.cartItem.findUnique({
      where: {
        cartId_wineId: {
          cartId,
          wineId
        }
      },
      include: {
        wine: {
          include: {
            inventory: true
          }
        }
      }
    });

    if (!existingItem) {
      throw new AppError('Item not found in cart', 404);
    }

    // Check inventory
    const totalInventory = existingItem.wine.inventory.reduce(
      (sum, inv) => sum + inv.quantity - inv.reservedQty, 
      0
    );
    if (totalInventory < quantity) {
      throw new AppError('Insufficient inventory', 400);
    }

    const cartItem = await prisma.cartItem.update({
      where: { id: existingItem.id },
      data: { quantity },
      include: {
        wine: {
          include: {
            images: {
              where: { isPrimary: true },
              take: 1
            },
            prices: {
              where: { isActive: true }
            },
            inventory: true
          }
        }
      }
    });

    return this.transformCartItem(cartItem);
  }

  /**
   * Remove item from cart
   */
  async removeFromCart(cartId: string, wineId: string): Promise<void> {
    const existingItem = await prisma.cartItem.findUnique({
      where: {
        cartId_wineId: {
          cartId,
          wineId
        }
      }
    });

    if (!existingItem) {
      throw new AppError('Item not found in cart', 404);
    }

    await prisma.cartItem.delete({
      where: { id: existingItem.id }
    });
  }

  /**
   * Clear cart
   */
  async clearCart(cartId: string): Promise<void> {
    await prisma.cartItem.deleteMany({
      where: { cartId }
    });
  }

  /**
   * Get cart summary with totals
   */
  async getCartSummary(cartId: string, currency: string = 'USD'): Promise<CartSummary> {
    const cart = await prisma.cart.findUnique({
      where: { id: cartId },
      include: {
        items: {
          include: {
            wine: {
              include: {
                images: {
                  where: { isPrimary: true },
                  take: 1
                },
                prices: {
                  where: { 
                    isActive: true,
                    currency: currency
                  }
                },
                inventory: true
              }
            }
          }
        }
      }
    });

    if (!cart) {
      throw new AppError('Cart not found', 404);
    }

    let subtotal = 0;
    let itemCount = 0;

    for (const item of cart.items) {
      const price = item.wine.prices.find(p => p.currency === currency);
      if (price) {
        subtotal += parseFloat(price.price.toString()) * item.quantity;
      }
      itemCount += item.quantity;
    }

    return {
      itemCount,
      subtotal,
      currency,
      items: cart.items.map((item: any) => this.transformCartItem(item))
    };
  }

  /**
   * Merge guest cart with user cart on login
   */
  async mergeGuestCart(guestSessionId: string, userId: string): Promise<Cart> {
    const guestCart = await prisma.cart.findUnique({
      where: { sessionId: guestSessionId },
      include: { items: true }
    });

    if (!guestCart || guestCart.items.length === 0) {
      return this.getOrCreateCart(userId);
    }

    const userCart = await this.getOrCreateCart(userId);

    // Merge items from guest cart to user cart
    for (const guestItem of guestCart.items) {
      try {
        await this.addToCart(userCart.id, {
          wineId: guestItem.wineId,
          quantity: guestItem.quantity
        });
      } catch (error) {
        // Continue with other items if one fails
        console.error('Error merging cart item:', error);
      }
    }

    // Delete guest cart
    await prisma.cart.delete({
      where: { id: guestCart.id }
    });

    return this.getOrCreateCart(userId);
  }
}

export const cartService = new CartService();