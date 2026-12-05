
export type Json = string | number | boolean | null | { [key: string]: Json | undefined } | Json[]

export type Database = {
  
  "graphql_public": {
          Tables: {
            [_ in never]: never
          }
          Views: {
            [_ in never]: never
          }
          Functions: {
            "graphql":
{ Args: { "extensions"?: Json,"operationName"?: string,"query"?: string,"variables"?: Json }; Returns: Json
                           }
          }
          Enums: {
            [_ in never]: never
          }
          CompositeTypes: {
            [_ in never]: never
          }
        },"public": {
          Tables: {
            "account_types": {
                  Row: {
                    "account_type_id": number,"icon": string | null,"name": string,"nature": Database["public"]['Enums']["account_nature"],"sort_order": number,"user_id": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "account_type_id"?: never,"icon"?: string | null,"name": string,"nature": Database["public"]['Enums']["account_nature"],"sort_order"?: number,"user_id"?: string | null
                  }
                  Update: {
                    "account_type_id"?: never,"icon"?: string | null,"name"?: string,"nature"?: Database["public"]['Enums']["account_nature"],"sort_order"?: number,"user_id"?: string | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "account_types_user_id_fkey"
      columns: ["user_id"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["user_id"]
    },{
      foreignKeyName: "account_types_user_id_fkey"
      columns: ["user_id"]
isOneToOne: false
      referencedRelation: "v_my_balances"
      referencedColumns: ["other_user"]
    },{
      foreignKeyName: "account_types_user_id_fkey"
      columns: ["user_id"]
isOneToOne: false
      referencedRelation: "v_my_friends"
      referencedColumns: ["user_id"]
    }
                  ]
                },"accounts": {
                  Row: {
                    "account_id": number,"account_type_id": number | null,"created_at": string,"credit_limit": number | null,"currency": string,"is_archived": boolean,"is_default": boolean,"name": string,"updated_at": string,"user_id": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "account_id"?: never,"account_type_id"?: number | null,"created_at"?: string,"credit_limit"?: number | null,"currency"?: string,"is_archived"?: boolean,"is_default"?: boolean,"name": string,"updated_at"?: string,"user_id"?: string | null
                  }
                  Update: {
                    "account_id"?: never,"account_type_id"?: number | null,"created_at"?: string,"credit_limit"?: number | null,"currency"?: string,"is_archived"?: boolean,"is_default"?: boolean,"name"?: string,"updated_at"?: string,"user_id"?: string | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "accounts_account_type_id_fkey"
      columns: ["account_type_id"]
isOneToOne: false
      referencedRelation: "account_types"
      referencedColumns: ["account_type_id"]
    },{
      foreignKeyName: "accounts_user_id_fkey"
      columns: ["user_id"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["user_id"]
    },{
      foreignKeyName: "accounts_user_id_fkey"
      columns: ["user_id"]
isOneToOne: false
      referencedRelation: "v_my_balances"
      referencedColumns: ["other_user"]
    },{
      foreignKeyName: "accounts_user_id_fkey"
      columns: ["user_id"]
isOneToOne: false
      referencedRelation: "v_my_friends"
      referencedColumns: ["user_id"]
    }
                  ]
                },"attachments": {
                  Row: {
                    "attachment_id": number,"kind": Database["public"]['Enums']["attachment_kind"],"ocr_error": string | null,"ocr_raw": Json | null,"ocr_status": Database["public"]['Enums']["ocr_status"],"storage_path": string,"transaction_id": number | null,"uploaded_at": string,"uploaded_by": string
                  }
                  ComputedFields: never
                  Insert: {
                    "attachment_id"?: never,"kind"?: Database["public"]['Enums']["attachment_kind"],"ocr_error"?: string | null,"ocr_raw"?: Json | null,"ocr_status"?: Database["public"]['Enums']["ocr_status"],"storage_path": string,"transaction_id"?: number | null,"uploaded_at"?: string,"uploaded_by": string
                  }
                  Update: {
                    "attachment_id"?: never,"kind"?: Database["public"]['Enums']["attachment_kind"],"ocr_error"?: string | null,"ocr_raw"?: Json | null,"ocr_status"?: Database["public"]['Enums']["ocr_status"],"storage_path"?: string,"transaction_id"?: number | null,"uploaded_at"?: string,"uploaded_by"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "attachments_transaction_id_fkey"
      columns: ["transaction_id"]
isOneToOne: false
      referencedRelation: "transactions"
      referencedColumns: ["transaction_id"]
    },{
      foreignKeyName: "attachments_transaction_id_fkey"
      columns: ["transaction_id"]
isOneToOne: false
      referencedRelation: "v_my_expenses"
      referencedColumns: ["transaction_id"]
    },{
      foreignKeyName: "attachments_transaction_id_fkey"
      columns: ["transaction_id"]
isOneToOne: false
      referencedRelation: "v_my_transactions"
      referencedColumns: ["transaction_id"]
    },{
      foreignKeyName: "attachments_uploaded_by_fkey"
      columns: ["uploaded_by"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["user_id"]
    },{
      foreignKeyName: "attachments_uploaded_by_fkey"
      columns: ["uploaded_by"]
isOneToOne: false
      referencedRelation: "v_my_balances"
      referencedColumns: ["other_user"]
    },{
      foreignKeyName: "attachments_uploaded_by_fkey"
      columns: ["uploaded_by"]
isOneToOne: false
      referencedRelation: "v_my_friends"
      referencedColumns: ["user_id"]
    }
                  ]
                },"budgets": {
                  Row: {
                    "amount": number,"budget_id": number,"category_id": number | null,"created_at": string,"updated_at": string,"user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "amount": number,"budget_id"?: never,"category_id"?: number | null,"created_at"?: string,"updated_at"?: string,"user_id": string
                  }
                  Update: {
                    "amount"?: number,"budget_id"?: never,"category_id"?: number | null,"created_at"?: string,"updated_at"?: string,"user_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "budgets_category_id_fkey"
      columns: ["category_id"]
isOneToOne: false
      referencedRelation: "categories"
      referencedColumns: ["category_id"]
    },{
      foreignKeyName: "budgets_user_id_fkey"
      columns: ["user_id"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["user_id"]
    },{
      foreignKeyName: "budgets_user_id_fkey"
      columns: ["user_id"]
isOneToOne: false
      referencedRelation: "v_my_balances"
      referencedColumns: ["other_user"]
    },{
      foreignKeyName: "budgets_user_id_fkey"
      columns: ["user_id"]
isOneToOne: false
      referencedRelation: "v_my_friends"
      referencedColumns: ["user_id"]
    }
                  ]
                },"categories": {
                  Row: {
                    "category_id": number,"icon": string | null,"kind": Database["public"]['Enums']["category_kind"],"name": string,"user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "category_id"?: never,"icon"?: string | null,"kind"?: Database["public"]['Enums']["category_kind"],"name": string,"user_id": string
                  }
                  Update: {
                    "category_id"?: never,"icon"?: string | null,"kind"?: Database["public"]['Enums']["category_kind"],"name"?: string,"user_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "categories_user_id_fkey"
      columns: ["user_id"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["user_id"]
    },{
      foreignKeyName: "categories_user_id_fkey"
      columns: ["user_id"]
isOneToOne: false
      referencedRelation: "v_my_balances"
      referencedColumns: ["other_user"]
    },{
      foreignKeyName: "categories_user_id_fkey"
      columns: ["user_id"]
isOneToOne: false
      referencedRelation: "v_my_friends"
      referencedColumns: ["user_id"]
    }
                  ]
                },"expense_splits": {
                  Row: {
                    "share_amount": number,"split_method": Database["public"]['Enums']["split_method"],"transaction_id": number,"user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "share_amount": number,"split_method"?: Database["public"]['Enums']["split_method"],"transaction_id": number,"user_id": string
                  }
                  Update: {
                    "share_amount"?: number,"split_method"?: Database["public"]['Enums']["split_method"],"transaction_id"?: number,"user_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "expense_splits_transaction_id_fkey"
      columns: ["transaction_id"]
isOneToOne: false
      referencedRelation: "transactions"
      referencedColumns: ["transaction_id"]
    },{
      foreignKeyName: "expense_splits_transaction_id_fkey"
      columns: ["transaction_id"]
isOneToOne: false
      referencedRelation: "v_my_expenses"
      referencedColumns: ["transaction_id"]
    },{
      foreignKeyName: "expense_splits_transaction_id_fkey"
      columns: ["transaction_id"]
isOneToOne: false
      referencedRelation: "v_my_transactions"
      referencedColumns: ["transaction_id"]
    },{
      foreignKeyName: "expense_splits_user_id_fkey"
      columns: ["user_id"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["user_id"]
    },{
      foreignKeyName: "expense_splits_user_id_fkey"
      columns: ["user_id"]
isOneToOne: false
      referencedRelation: "v_my_balances"
      referencedColumns: ["other_user"]
    },{
      foreignKeyName: "expense_splits_user_id_fkey"
      columns: ["user_id"]
isOneToOne: false
      referencedRelation: "v_my_friends"
      referencedColumns: ["user_id"]
    }
                  ]
                },"friendships": {
                  Row: {
                    "created_at": string,"friend_id": string,"status": Database["public"]['Enums']["friendship_status"],"user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"friend_id": string,"status"?: Database["public"]['Enums']["friendship_status"],"user_id": string
                  }
                  Update: {
                    "created_at"?: string,"friend_id"?: string,"status"?: Database["public"]['Enums']["friendship_status"],"user_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "friendships_friend_id_fkey"
      columns: ["friend_id"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["user_id"]
    },{
      foreignKeyName: "friendships_friend_id_fkey"
      columns: ["friend_id"]
isOneToOne: false
      referencedRelation: "v_my_balances"
      referencedColumns: ["other_user"]
    },{
      foreignKeyName: "friendships_friend_id_fkey"
      columns: ["friend_id"]
isOneToOne: false
      referencedRelation: "v_my_friends"
      referencedColumns: ["user_id"]
    },{
      foreignKeyName: "friendships_user_id_fkey"
      columns: ["user_id"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["user_id"]
    },{
      foreignKeyName: "friendships_user_id_fkey"
      columns: ["user_id"]
isOneToOne: false
      referencedRelation: "v_my_balances"
      referencedColumns: ["other_user"]
    },{
      foreignKeyName: "friendships_user_id_fkey"
      columns: ["user_id"]
isOneToOne: false
      referencedRelation: "v_my_friends"
      referencedColumns: ["user_id"]
    }
                  ]
                },"group_members": {
                  Row: {
                    "group_id": number,"joined_at": string,"user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "group_id": number,"joined_at"?: string,"user_id": string
                  }
                  Update: {
                    "group_id"?: number,"joined_at"?: string,"user_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "group_members_group_id_fkey"
      columns: ["group_id"]
isOneToOne: false
      referencedRelation: "groups"
      referencedColumns: ["group_id"]
    },{
      foreignKeyName: "group_members_user_id_fkey"
      columns: ["user_id"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["user_id"]
    },{
      foreignKeyName: "group_members_user_id_fkey"
      columns: ["user_id"]
isOneToOne: false
      referencedRelation: "v_my_balances"
      referencedColumns: ["other_user"]
    },{
      foreignKeyName: "group_members_user_id_fkey"
      columns: ["user_id"]
isOneToOne: false
      referencedRelation: "v_my_friends"
      referencedColumns: ["user_id"]
    }
                  ]
                },"groups": {
                  Row: {
                    "created_at": string,"created_by": string,"group_id": number,"name": string
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"created_by": string,"group_id"?: never,"name": string
                  }
                  Update: {
                    "created_at"?: string,"created_by"?: string,"group_id"?: never,"name"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "groups_created_by_fkey"
      columns: ["created_by"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["user_id"]
    },{
      foreignKeyName: "groups_created_by_fkey"
      columns: ["created_by"]
isOneToOne: false
      referencedRelation: "v_my_balances"
      referencedColumns: ["other_user"]
    },{
      foreignKeyName: "groups_created_by_fkey"
      columns: ["created_by"]
isOneToOne: false
      referencedRelation: "v_my_friends"
      referencedColumns: ["user_id"]
    }
                  ]
                },"item_splits": {
                  Row: {
                    "item_id": number,"share": number | null,"user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "item_id": number,"share"?: number | null,"user_id": string
                  }
                  Update: {
                    "item_id"?: number,"share"?: number | null,"user_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "item_splits_item_id_fkey"
      columns: ["item_id"]
isOneToOne: false
      referencedRelation: "transaction_items"
      referencedColumns: ["item_id"]
    },{
      foreignKeyName: "item_splits_user_id_fkey"
      columns: ["user_id"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["user_id"]
    },{
      foreignKeyName: "item_splits_user_id_fkey"
      columns: ["user_id"]
isOneToOne: false
      referencedRelation: "v_my_balances"
      referencedColumns: ["other_user"]
    },{
      foreignKeyName: "item_splits_user_id_fkey"
      columns: ["user_id"]
isOneToOne: false
      referencedRelation: "v_my_friends"
      referencedColumns: ["user_id"]
    }
                  ]
                },"ledger_entries": {
                  Row: {
                    "account_id": number,"amount": number,"entry_id": number,"transaction_id": number
                  }
                  ComputedFields: never
                  Insert: {
                    "account_id": number,"amount": number,"entry_id"?: never,"transaction_id": number
                  }
                  Update: {
                    "account_id"?: number,"amount"?: number,"entry_id"?: never,"transaction_id"?: number
                  }
                  Relationships: [
                    {
      foreignKeyName: "ledger_entries_account_id_fkey"
      columns: ["account_id"]
isOneToOne: false
      referencedRelation: "accounts"
      referencedColumns: ["account_id"]
    },{
      foreignKeyName: "ledger_entries_account_id_fkey"
      columns: ["account_id"]
isOneToOne: false
      referencedRelation: "v_account_balances"
      referencedColumns: ["account_id"]
    },{
      foreignKeyName: "ledger_entries_transaction_id_fkey"
      columns: ["transaction_id"]
isOneToOne: false
      referencedRelation: "transactions"
      referencedColumns: ["transaction_id"]
    },{
      foreignKeyName: "ledger_entries_transaction_id_fkey"
      columns: ["transaction_id"]
isOneToOne: false
      referencedRelation: "v_my_expenses"
      referencedColumns: ["transaction_id"]
    },{
      foreignKeyName: "ledger_entries_transaction_id_fkey"
      columns: ["transaction_id"]
isOneToOne: false
      referencedRelation: "v_my_transactions"
      referencedColumns: ["transaction_id"]
    }
                  ]
                },"merchants": {
                  Row: {
                    "address": string | null,"created_at": string,"merchant_id": number,"name": string,"normalized_name": string
                  }
                  ComputedFields: never
                  Insert: {
                    "address"?: string | null,"created_at"?: string,"merchant_id"?: never,"name": string,"normalized_name": string
                  }
                  Update: {
                    "address"?: string | null,"created_at"?: string,"merchant_id"?: never,"name"?: string,"normalized_name"?: string
                  }
                  Relationships: [
                    
                  ]
                },"profiles": {
                  Row: {
                    "created_at": string,"display_name": string,"email": string | null,"guest_owner": string | null,"home_currency": string,"is_guest": boolean,"updated_at": string,"user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"display_name": string,"email"?: string | null,"guest_owner"?: string | null,"home_currency"?: string,"is_guest"?: boolean,"updated_at"?: string,"user_id"?: string
                  }
                  Update: {
                    "created_at"?: string,"display_name"?: string,"email"?: string | null,"guest_owner"?: string | null,"home_currency"?: string,"is_guest"?: boolean,"updated_at"?: string,"user_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "profiles_guest_owner_fkey"
      columns: ["guest_owner"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["user_id"]
    },{
      foreignKeyName: "profiles_guest_owner_fkey"
      columns: ["guest_owner"]
isOneToOne: false
      referencedRelation: "v_my_balances"
      referencedColumns: ["other_user"]
    },{
      foreignKeyName: "profiles_guest_owner_fkey"
      columns: ["guest_owner"]
isOneToOne: false
      referencedRelation: "v_my_friends"
      referencedColumns: ["user_id"]
    }
                  ]
                },"settlements": {
                  Row: {
                    "amount": number,"created_at": string,"from_user": string,"settlement_id": number,"to_user": string,"transaction_id": number
                  }
                  ComputedFields: never
                  Insert: {
                    "amount": number,"created_at"?: string,"from_user": string,"settlement_id"?: never,"to_user": string,"transaction_id": number
                  }
                  Update: {
                    "amount"?: number,"created_at"?: string,"from_user"?: string,"settlement_id"?: never,"to_user"?: string,"transaction_id"?: number
                  }
                  Relationships: [
                    {
      foreignKeyName: "settlements_from_user_fkey"
      columns: ["from_user"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["user_id"]
    },{
      foreignKeyName: "settlements_from_user_fkey"
      columns: ["from_user"]
isOneToOne: false
      referencedRelation: "v_my_balances"
      referencedColumns: ["other_user"]
    },{
      foreignKeyName: "settlements_from_user_fkey"
      columns: ["from_user"]
isOneToOne: false
      referencedRelation: "v_my_friends"
      referencedColumns: ["user_id"]
    },{
      foreignKeyName: "settlements_to_user_fkey"
      columns: ["to_user"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["user_id"]
    },{
      foreignKeyName: "settlements_to_user_fkey"
      columns: ["to_user"]
isOneToOne: false
      referencedRelation: "v_my_balances"
      referencedColumns: ["other_user"]
    },{
      foreignKeyName: "settlements_to_user_fkey"
      columns: ["to_user"]
isOneToOne: false
      referencedRelation: "v_my_friends"
      referencedColumns: ["user_id"]
    },{
      foreignKeyName: "settlements_transaction_id_fkey"
      columns: ["transaction_id"]
isOneToOne: true
      referencedRelation: "transactions"
      referencedColumns: ["transaction_id"]
    },{
      foreignKeyName: "settlements_transaction_id_fkey"
      columns: ["transaction_id"]
isOneToOne: true
      referencedRelation: "v_my_expenses"
      referencedColumns: ["transaction_id"]
    },{
      foreignKeyName: "settlements_transaction_id_fkey"
      columns: ["transaction_id"]
isOneToOne: true
      referencedRelation: "v_my_transactions"
      referencedColumns: ["transaction_id"]
    }
                  ]
                },"transaction_items": {
                  Row: {
                    "category_id": number | null,"discount_amount": number,"item_id": number,"line_total": number | null,"name": string,"ocr_confidence": number | null,"position": number,"quantity": number,"source": Database["public"]['Enums']["item_source"],"split_by": Database["public"]['Enums']["item_split_method"],"transaction_id": number,"unit_price": number
                  }
                  ComputedFields: never
                  Insert: {
                    "category_id"?: number | null,"discount_amount"?: number,"item_id"?: never,"line_total"?: never,"name": string,"ocr_confidence"?: number | null,"position"?: number,"quantity"?: number,"source"?: Database["public"]['Enums']["item_source"],"split_by"?: Database["public"]['Enums']["item_split_method"],"transaction_id": number,"unit_price": number
                  }
                  Update: {
                    "category_id"?: number | null,"discount_amount"?: number,"item_id"?: never,"line_total"?: never,"name"?: string,"ocr_confidence"?: number | null,"position"?: number,"quantity"?: number,"source"?: Database["public"]['Enums']["item_source"],"split_by"?: Database["public"]['Enums']["item_split_method"],"transaction_id"?: number,"unit_price"?: number
                  }
                  Relationships: [
                    {
      foreignKeyName: "transaction_items_category_id_fkey"
      columns: ["category_id"]
isOneToOne: false
      referencedRelation: "categories"
      referencedColumns: ["category_id"]
    },{
      foreignKeyName: "transaction_items_transaction_id_fkey"
      columns: ["transaction_id"]
isOneToOne: false
      referencedRelation: "transactions"
      referencedColumns: ["transaction_id"]
    },{
      foreignKeyName: "transaction_items_transaction_id_fkey"
      columns: ["transaction_id"]
isOneToOne: false
      referencedRelation: "v_my_expenses"
      referencedColumns: ["transaction_id"]
    },{
      foreignKeyName: "transaction_items_transaction_id_fkey"
      columns: ["transaction_id"]
isOneToOne: false
      referencedRelation: "v_my_transactions"
      referencedColumns: ["transaction_id"]
    }
                  ]
                },"transaction_places": {
                  Row: {
                    "merchant_id": number,"position": number,"transaction_id": number
                  }
                  ComputedFields: never
                  Insert: {
                    "merchant_id": number,"position"?: number,"transaction_id": number
                  }
                  Update: {
                    "merchant_id"?: number,"position"?: number,"transaction_id"?: number
                  }
                  Relationships: [
                    {
      foreignKeyName: "transaction_places_merchant_id_fkey"
      columns: ["merchant_id"]
isOneToOne: false
      referencedRelation: "merchants"
      referencedColumns: ["merchant_id"]
    },{
      foreignKeyName: "transaction_places_merchant_id_fkey"
      columns: ["merchant_id"]
isOneToOne: false
      referencedRelation: "v_my_places"
      referencedColumns: ["merchant_id"]
    },{
      foreignKeyName: "transaction_places_transaction_id_fkey"
      columns: ["transaction_id"]
isOneToOne: false
      referencedRelation: "transactions"
      referencedColumns: ["transaction_id"]
    },{
      foreignKeyName: "transaction_places_transaction_id_fkey"
      columns: ["transaction_id"]
isOneToOne: false
      referencedRelation: "v_my_expenses"
      referencedColumns: ["transaction_id"]
    },{
      foreignKeyName: "transaction_places_transaction_id_fkey"
      columns: ["transaction_id"]
isOneToOne: false
      referencedRelation: "v_my_transactions"
      referencedColumns: ["transaction_id"]
    }
                  ]
                },"transactions": {
                  Row: {
                    "category_id": number | null,"created_at": string,"created_by": string,"currency": string,"description": string | null,"group_id": number | null,"occurred_on": string,"paid_by": string,"subtotal": number | null,"tax_amount": number,"tip_amount": number,"total_amount": number,"transaction_id": number,"txn_type": Database["public"]['Enums']["txn_type"],"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "category_id"?: number | null,"created_at"?: string,"created_by": string,"currency"?: string,"description"?: string | null,"group_id"?: number | null,"occurred_on": string,"paid_by": string,"subtotal"?: number | null,"tax_amount"?: number,"tip_amount"?: number,"total_amount": number,"transaction_id"?: never,"txn_type": Database["public"]['Enums']["txn_type"],"updated_at"?: string
                  }
                  Update: {
                    "category_id"?: number | null,"created_at"?: string,"created_by"?: string,"currency"?: string,"description"?: string | null,"group_id"?: number | null,"occurred_on"?: string,"paid_by"?: string,"subtotal"?: number | null,"tax_amount"?: number,"tip_amount"?: number,"total_amount"?: number,"transaction_id"?: never,"txn_type"?: Database["public"]['Enums']["txn_type"],"updated_at"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "transactions_category_id_fkey"
      columns: ["category_id"]
isOneToOne: false
      referencedRelation: "categories"
      referencedColumns: ["category_id"]
    },{
      foreignKeyName: "transactions_created_by_fkey"
      columns: ["created_by"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["user_id"]
    },{
      foreignKeyName: "transactions_created_by_fkey"
      columns: ["created_by"]
isOneToOne: false
      referencedRelation: "v_my_balances"
      referencedColumns: ["other_user"]
    },{
      foreignKeyName: "transactions_created_by_fkey"
      columns: ["created_by"]
isOneToOne: false
      referencedRelation: "v_my_friends"
      referencedColumns: ["user_id"]
    },{
      foreignKeyName: "transactions_group_id_fkey"
      columns: ["group_id"]
isOneToOne: false
      referencedRelation: "groups"
      referencedColumns: ["group_id"]
    },{
      foreignKeyName: "transactions_paid_by_fkey"
      columns: ["paid_by"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["user_id"]
    },{
      foreignKeyName: "transactions_paid_by_fkey"
      columns: ["paid_by"]
isOneToOne: false
      referencedRelation: "v_my_balances"
      referencedColumns: ["other_user"]
    },{
      foreignKeyName: "transactions_paid_by_fkey"
      columns: ["paid_by"]
isOneToOne: false
      referencedRelation: "v_my_friends"
      referencedColumns: ["user_id"]
    }
                  ]
                }
          }
          Views: {
            "v_account_balances": {
                  Row: {
                    "account_id": number,"account_type_id": number | null,"available_credit": number | null,"balance": number | null,"credit_limit": number | null,"currency": string,"display_amount": number | null,"icon": string | null,"is_archived": boolean,"is_default": boolean,"name": string,"nature": Database["public"]['Enums']["account_nature"],"sort_order": number,"type_name": string
                  }
                  ComputedFields: never
                  Relationships: [
                    {
      foreignKeyName: "accounts_account_type_id_fkey"
      columns: ["account_type_id"]
isOneToOne: false
      referencedRelation: "account_types"
      referencedColumns: ["account_type_id"]
    }
                  ]
                },"v_my_balances": {
                  Row: {
                    "amount": number | null,"display_name": string,"is_guest": boolean,"other_user": string
                  }
                  ComputedFields: never
                  Relationships: [
                    
                  ]
                },"v_my_expenses": {
                  Row: {
                    "category_id": number | null,"category_name": string | null,"created_by": string,"currency": string,"description": string | null,"has_receipt": boolean | null,"i_paid": boolean | null,"my_share": number | null,"occurred_on": string,"paid_by": string,"paid_by_name": string,"people_count": number | null,"place_names": string | null,"total_amount": number,"transaction_id": number
                  }
                  ComputedFields: never
                  Relationships: [
                    {
      foreignKeyName: "transactions_category_id_fkey"
      columns: ["category_id"]
isOneToOne: false
      referencedRelation: "categories"
      referencedColumns: ["category_id"]
    },{
      foreignKeyName: "transactions_created_by_fkey"
      columns: ["created_by"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["user_id"]
    },{
      foreignKeyName: "transactions_created_by_fkey"
      columns: ["created_by"]
isOneToOne: false
      referencedRelation: "v_my_balances"
      referencedColumns: ["other_user"]
    },{
      foreignKeyName: "transactions_created_by_fkey"
      columns: ["created_by"]
isOneToOne: false
      referencedRelation: "v_my_friends"
      referencedColumns: ["user_id"]
    },{
      foreignKeyName: "transactions_paid_by_fkey"
      columns: ["paid_by"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["user_id"]
    },{
      foreignKeyName: "transactions_paid_by_fkey"
      columns: ["paid_by"]
isOneToOne: false
      referencedRelation: "v_my_balances"
      referencedColumns: ["other_user"]
    },{
      foreignKeyName: "transactions_paid_by_fkey"
      columns: ["paid_by"]
isOneToOne: false
      referencedRelation: "v_my_friends"
      referencedColumns: ["user_id"]
    }
                  ]
                },"v_my_friends": {
                  Row: {
                    "balance": number | null,"display_name": string,"email": string | null,"is_guest": boolean,"requested_by_me": boolean | null,"status": Database["public"]['Enums']["friendship_status"],"user_id": string
                  }
                  ComputedFields: never
                  Relationships: [
                    
                  ]
                },"v_my_places": {
                  Row: {
                    "address": string | null,"currency": string | null,"last_visit": string | null,"merchant_id": number,"my_spent": number | null,"name": string,"visits": number | null
                  }
                  ComputedFields: never
                  Relationships: [
                    
                  ]
                },"v_my_transactions": {
                  Row: {
                    "account_names": string | null,"category_name": string | null,"currency": string,"description": string | null,"i_paid": boolean | null,"my_amount": number | null,"occurred_on": string,"paid_by": string,"paid_by_name": string,"people_count": number | null,"place_names": string | null,"total_amount": number,"transaction_id": number,"txn_type": Database["public"]['Enums']["txn_type"]
                  }
                  ComputedFields: never
                  Relationships: [
                    {
      foreignKeyName: "transactions_paid_by_fkey"
      columns: ["paid_by"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["user_id"]
    },{
      foreignKeyName: "transactions_paid_by_fkey"
      columns: ["paid_by"]
isOneToOne: false
      referencedRelation: "v_my_balances"
      referencedColumns: ["other_user"]
    },{
      foreignKeyName: "transactions_paid_by_fkey"
      columns: ["paid_by"]
isOneToOne: false
      referencedRelation: "v_my_friends"
      referencedColumns: ["user_id"]
    }
                  ]
                },"v_pairwise_balances": {
                  Row: {
                    "a_owes_b": number | null,"user_a": string | null,"user_b": string | null
                  }
                  ComputedFields: never
                  Relationships: [
                    
                  ]
                }
          }
          Functions: {
            "add_guest":
{ Args: { "p_display_name": string }; Returns: string
                           },
"archive_account":
{ Args: { "p_account_id": number }; Returns: undefined
                           },
"create_account_type":
{ Args: { "p_icon"?: string,"p_name": string,"p_nature": Database["public"]['Enums']["account_nature"] }; Returns: number
                           },
"create_expense":
{ Args: { "p_account_id"?: number,"p_attachment_id"?: number,"p_category_id"?: number,"p_description"?: string,"p_items"?: Json,"p_merchant"?: Json,"p_occurred_on": string,"p_paid_by": string,"p_split_with"?: (string)[],"p_subtotal"?: number,"p_tax"?: number,"p_tip"?: number,"p_total"?: number }; Returns: number
                           },
"create_group":
{ Args: { "p_members": (string)[],"p_name": string }; Returns: number
                           },
"create_income":
{ Args: { "p_account_id": number,"p_amount": number,"p_attachment_id"?: number,"p_category_id"?: number,"p_description"?: string,"p_occurred_on"?: string }; Returns: number
                           },
"create_transfer":
{ Args: { "p_amount": number,"p_attachment_id"?: number,"p_from_account": number,"p_note"?: string,"p_occurred_on"?: string,"p_to_account": number }; Returns: number
                           },
"create_wallet":
{ Args: { "p_account_type_id": number,"p_credit_limit"?: number,"p_currency"?: string,"p_name": string,"p_occurred_on"?: string,"p_opening_balance"?: number }; Returns: number
                           },
"create_wallets":
{ Args: { "p_occurred_on"?: string,"p_wallets": Json }; Returns: (number)[]
                           },
"delete_budget":
{ Args: { "p_budget_id": number }; Returns: undefined
                           },
"delete_expense":
{ Args: { "p_transaction_id": number }; Returns: undefined
                           },
"get_budget_progress":
{ Args: { "p_month": string }; Returns: {
              "budget": number,"budget_id": number,"category_id": number,"name": string,"pct_used": number,"remaining": number,"spent": number
            }[]
                           },
"get_calendar_month":
{ Args: { "p_month": string }; Returns: {
              "my_income": number,"my_spending": number,"occurred_on": string
            }[]
                           },
"get_category_breakdown":
{ Args: { "p_month": string }; Returns: {
              "amount": number,"category_id": number,"name": string,"pct": number
            }[]
                           },
"get_expenses_with":
{ Args: { "p_friend": string,"p_limit"?: number }; Returns: {
              "category_id": number | null,
"category_name": string | null,
"created_by": string,
"currency": string,
"description": string | null,
"has_receipt": boolean | null,
"i_paid": boolean | null,
"my_share": number | null,
"occurred_on": string,
"paid_by": string,
"paid_by_name": string,
"people_count": number | null,
"place_names": string | null,
"total_amount": number,
"transaction_id": number
            }[]
                          SetofOptions: {
        from: "*"
        to: "v_my_expenses"
        isOneToOne: false
        isSetofReturn: true
      } },
"get_home_summary":
{ Args: { "p_today": string }; Returns: {
              "i_owe": number,"month_spending": number,"net_worth": number,"owed_to_me": number,"total_assets": number,"total_liabilities": number
            }[]
                           },
"get_month_stats":
{ Args: { "p_month": string,"p_today"?: string }; Returns: {
              "avg_per_day": number,"biggest_amount": number,"biggest_place": string,"change_pct": number,"earned": number,"expense_count": number,"last_month_spent": number,"net": number,"spent": number,"top_place": string,"top_place_amount": number
            }[]
                           },
"get_month_total":
{ Args: { "p_month": string }; Returns: number
                           },
"merge_guest":
{ Args: { "p_friend": string,"p_guest": string }; Returns: undefined
                           },
"preview_expense_shares":
{ Args: { "p_items"?: Json,"p_split_with"?: (string)[],"p_total": number }; Returns: {
              "share": number,"user_id": string
            }[]
                           },
"rename_account":
{ Args: { "p_account_id": number,"p_name": string }; Returns: undefined
                           },
"respond_friend_request":
{ Args: { "p_accept": boolean,"p_requester": string }; Returns: undefined
                           },
"send_friend_request":
{ Args: { "p_email": string }; Returns: string
                           },
"set_budget":
{ Args: { "p_amount": number,"p_category_id"?: number }; Returns: number
                           },
"set_default_account":
{ Args: { "p_account_id": number }; Returns: undefined
                           },
"settle_up":
{ Args: { "p_account_id": number,"p_amount": number,"p_from_user": string,"p_occurred_on"?: string,"p_to_user": string }; Returns: number
                           },
"update_expense":
{ Args: { "p_account_id"?: number,"p_attachment_id"?: number,"p_category_id"?: number,"p_description"?: string,"p_items"?: Json,"p_merchant"?: Json,"p_occurred_on": string,"p_paid_by": string,"p_split_with"?: (string)[],"p_subtotal"?: number,"p_tax"?: number,"p_tip"?: number,"p_total"?: number,"p_transaction_id": number }; Returns: number
                           }
          }
          Enums: {
            "account_nature": "asset"|"liability","attachment_kind": "receipt"|"item","category_kind": "expense"|"income","friendship_status": "pending"|"accepted"|"blocked","item_source": "manual"|"ocr","item_split_method": "equal"|"quantity"|"amount","ocr_status": "none"|"pending"|"done"|"failed","split_method": "equal"|"exact"|"percent"|"by_item","txn_type": "expense"|"income"|"transfer"|"settlement"|"opening"
          }
          CompositeTypes: {
            [_ in never]: never
          }
        }
}

type DatabaseWithoutInternals = Omit<Database, '__InternalSupabase'>

type DefaultSchema = DatabaseWithoutInternals[Extract<keyof Database, "public">]

export type Tables<
  DefaultSchemaTableNameOrOptions extends
    | keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])
    : never = never
> = DefaultSchemaTableNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
      DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])[TableName] extends {
      Row: infer R
    }
    ? R
    : never
  : DefaultSchemaTableNameOrOptions extends keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
  ? (DefaultSchema["Tables"] & DefaultSchema["Views"])[DefaultSchemaTableNameOrOptions] extends {
      Row: infer R
    }
    ? R
    : never
  : never

export type TablesInsert<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never = never
> = DefaultSchemaTableNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Insert: infer I
    }
    ? I
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
  ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
      Insert: infer I
    }
    ? I
    : never
  : never

export type TablesUpdate<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never = never
> = DefaultSchemaTableNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Update: infer U
    }
    ? U
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
  ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
      Update: infer U
    }
    ? U
    : never
  : never

export type Enums<
  DefaultSchemaEnumNameOrOptions extends
    | keyof DefaultSchema["Enums"]
    | { schema: keyof DatabaseWithoutInternals },
  EnumName extends DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"]
    : never = never
> = DefaultSchemaEnumNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"][EnumName]
  : DefaultSchemaEnumNameOrOptions extends keyof DefaultSchema["Enums"]
  ? DefaultSchema["Enums"][DefaultSchemaEnumNameOrOptions]
  : never

export type CompositeTypes<
  PublicCompositeTypeNameOrOptions extends
    | keyof DefaultSchema["CompositeTypes"]
    | { schema: keyof DatabaseWithoutInternals },
  CompositeTypeName extends PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"]
    : never = never
> = PublicCompositeTypeNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"][CompositeTypeName]
  : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema["CompositeTypes"]
  ? DefaultSchema["CompositeTypes"][PublicCompositeTypeNameOrOptions]
  : never

export const Constants = {
  "graphql_public": {
          Enums: {
            
          }
        },"public": {
          Enums: {
            "account_nature": ["asset", "liability"],"attachment_kind": ["receipt", "item"],"category_kind": ["expense", "income"],"friendship_status": ["pending", "accepted", "blocked"],"item_source": ["manual", "ocr"],"item_split_method": ["equal", "quantity", "amount"],"ocr_status": ["none", "pending", "done", "failed"],"split_method": ["equal", "exact", "percent", "by_item"],"txn_type": ["expense", "income", "transfer", "settlement", "opening"]
          }
        }
} as const
