export type Json = string | number | boolean | null | { [key: string]: Json | undefined } | Json[];

export type Database = {
  // Allows to automatically instantiate createClient with right options
  // instead of createClient<Database, { PostgrestVersion: 'XX' }>(URL, KEY)
  __InternalSupabase: {
    PostgrestVersion: "17.1";
  };
  public: {
    Tables: {
      match_logs: {
        Row: {
          attributes: Json | null;
          created_at: string;
          id: string;
          project_id: string | null;
          project_name: string | null;
          reason: string | null;
          url1: string | null;
          url2: string | null;
          user_id: string | null;
          verdict: string | null;
        };
        Insert: {
          attributes?: Json | null;
          created_at?: string;
          id?: string;
          project_id?: string | null;
          project_name?: string | null;
          reason?: string | null;
          url1?: string | null;
          url2?: string | null;
          user_id?: string | null;
          verdict?: string | null;
        };
        Update: {
          attributes?: Json | null;
          created_at?: string;
          id?: string;
          project_id?: string | null;
          project_name?: string | null;
          reason?: string | null;
          url1?: string | null;
          url2?: string | null;
          user_id?: string | null;
          verdict?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "match_logs_project_id_fkey";
            columns: ["project_id"];
            isOneToOne: false;
            referencedRelation: "projects";
            referencedColumns: ["id"];
          },
        ];
      };
      monthly_summaries: {
        Row: {
          completed_production: number;
          created_at: string;
          daily_production: Json;
          id: string;
          month: number;
          notes: string;
          production_target: number;
          qc_correct_match: number;
          qc_errors: number;
          qc_skip_count: number;
          qc_total_checked: number;
          qc_wrong_match: number;
          sheet_url: string;
          total_production: number;
          updated_at: string;
          updated_by: string | null;
          updated_by_username: string;
          user_metrics: Json;
          year: number;
        };
        Insert: {
          completed_production?: number;
          created_at?: string;
          daily_production?: Json;
          id?: string;
          month: number;
          notes?: string;
          production_target?: number;
          qc_correct_match?: number;
          qc_errors?: number;
          qc_skip_count?: number;
          qc_total_checked?: number;
          qc_wrong_match?: number;
          sheet_url?: string;
          total_production?: number;
          updated_at?: string;
          updated_by?: string | null;
          updated_by_username?: string;
          user_metrics?: Json;
          year: number;
        };
        Update: {
          completed_production?: number;
          created_at?: string;
          daily_production?: Json;
          id?: string;
          month?: number;
          notes?: string;
          production_target?: number;
          qc_correct_match?: number;
          qc_errors?: number;
          qc_skip_count?: number;
          qc_total_checked?: number;
          qc_wrong_match?: number;
          sheet_url?: string;
          total_production?: number;
          updated_at?: string;
          updated_by?: string | null;
          updated_by_username?: string;
          user_metrics?: Json;
          year?: number;
        };
        Relationships: [
          {
            foreignKeyName: "monthly_summaries_updated_by_fkey";
            columns: ["updated_by"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
        ];
      };
      profiles: {
        Row: {
          created_at: string;
          full_name: string;
          id: string;
          is_active: boolean;
          source_user_id: string | null;
          username: string;
        };
        Insert: {
          created_at?: string;
          full_name?: string;
          id: string;
          is_active?: boolean;
          source_user_id?: string | null;
          username: string;
        };
        Update: {
          created_at?: string;
          full_name?: string;
          id?: string;
          is_active?: boolean;
          source_user_id?: string | null;
          username?: string;
        };
        Relationships: [];
      };
      project_members: {
        Row: {
          created_at: string;
          project_id: string;
          user_id: string;
        };
        Insert: {
          created_at?: string;
          project_id: string;
          user_id: string;
        };
        Update: {
          created_at?: string;
          project_id?: string;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "project_members_project_id_fkey";
            columns: ["project_id"];
            isOneToOne: false;
            referencedRelation: "projects";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "project_members_user_id_fkey";
            columns: ["user_id"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
        ];
      };
      projects: {
        Row: {
          created_at: string;
          id: string;
          instructions: string;
          name: string;
          source_id: string | null;
          website: string;
        };
        Insert: {
          created_at?: string;
          id?: string;
          instructions?: string;
          name: string;
          source_id?: string | null;
          website?: string;
        };
        Update: {
          created_at?: string;
          id?: string;
          instructions?: string;
          name?: string;
          source_id?: string | null;
          website?: string;
        };
        Relationships: [];
      };
      push_message_deliveries: {
        Row: {
          created_at: string;
          message_id: string;
        };
        Insert: {
          created_at?: string;
          message_id: string;
        };
        Update: {
          created_at?: string;
          message_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "push_message_deliveries_message_id_fkey";
            columns: ["message_id"];
            isOneToOne: true;
            referencedRelation: "qd_messages";
            referencedColumns: ["id"];
          },
        ];
      };
      push_subscriptions: {
        Row: {
          auth: string;
          created_at: string;
          endpoint: string;
          id: string;
          p256dh: string;
          updated_at: string;
          user_agent: string | null;
          user_id: string;
        };
        Insert: {
          auth: string;
          created_at?: string;
          endpoint: string;
          id?: string;
          p256dh: string;
          updated_at?: string;
          user_agent?: string | null;
          user_id: string;
        };
        Update: {
          auth?: string;
          created_at?: string;
          endpoint?: string;
          id?: string;
          p256dh?: string;
          updated_at?: string;
          user_agent?: string | null;
          user_id?: string;
        };
        Relationships: [];
      };
      qd_action_permissions: {
        Row: {
          created_at: string;
          granted_by: string;
          user_id: string;
        };
        Insert: {
          created_at?: string;
          granted_by: string;
          user_id: string;
        };
        Update: {
          created_at?: string;
          granted_by?: string;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "qd_action_permissions_user_id_fkey";
            columns: ["user_id"];
            isOneToOne: true;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
        ];
      };
      qd_chat_logo: {
        Row: {
          id: string;
          storage_path: string;
          updated_at: string;
          updated_by: string;
        };
        Insert: {
          id?: string;
          storage_path: string;
          updated_at?: string;
          updated_by: string;
        };
        Update: {
          id?: string;
          storage_path?: string;
          updated_at?: string;
          updated_by?: string;
        };
        Relationships: [];
      };
      qd_messages: {
        Row: {
          attachment_name: string | null;
          attachment_path: string | null;
          attachment_size: number | null;
          attachment_type: string | null;
          author_id: string | null;
          author_username: string;
          body: string;
          created_at: string;
          id: string;
          reply_to: string | null;
        };
        Insert: {
          attachment_name?: string | null;
          attachment_path?: string | null;
          attachment_size?: number | null;
          attachment_type?: string | null;
          author_id?: string | null;
          author_username: string;
          body?: string;
          created_at?: string;
          id?: string;
          reply_to?: string | null;
        };
        Update: {
          attachment_name?: string | null;
          attachment_path?: string | null;
          attachment_size?: number | null;
          attachment_type?: string | null;
          author_id?: string | null;
          author_username?: string;
          body?: string;
          created_at?: string;
          id?: string;
          reply_to?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "qd_messages_author_id_fkey";
            columns: ["author_id"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "qd_messages_reply_to_fkey";
            columns: ["reply_to"];
            isOneToOne: false;
            referencedRelation: "qd_messages";
            referencedColumns: ["id"];
          },
        ];
      };
      qd_reactions: {
        Row: {
          created_at: string;
          emoji: string;
          id: string;
          message_id: string;
          user_id: string;
          username: string;
        };
        Insert: {
          created_at?: string;
          emoji: string;
          id?: string;
          message_id: string;
          user_id: string;
          username?: string;
        };
        Update: {
          created_at?: string;
          emoji?: string;
          id?: string;
          message_id?: string;
          user_id?: string;
          username?: string;
        };
        Relationships: [
          {
            foreignKeyName: "qd_reactions_message_id_fkey";
            columns: ["message_id"];
            isOneToOne: false;
            referencedRelation: "qd_messages";
            referencedColumns: ["id"];
          },
        ];
      };
      qd_saved_items: {
        Row: {
          created_at: string;
          id: string;
          message_id: string;
          note: string;
          user_id: string;
          username: string;
        };
        Insert: {
          created_at?: string;
          id?: string;
          message_id: string;
          note?: string;
          user_id: string;
          username?: string;
        };
        Update: {
          created_at?: string;
          id?: string;
          message_id?: string;
          note?: string;
          user_id?: string;
          username?: string;
        };
        Relationships: [
          {
            foreignKeyName: "qd_saved_items_message_id_fkey";
            columns: ["message_id"];
            isOneToOne: false;
            referencedRelation: "qd_messages";
            referencedColumns: ["id"];
          },
        ];
      };
      qd_screenshot_logs: {
        Row: {
          attachment_name: string;
          attachment_path: string;
          attachment_type: string;
          author_id: string | null;
          author_username: string;
          created_at: string;
          id: string;
          message_id: string | null;
          upload_date: string;
        };
        Insert: {
          attachment_name: string;
          attachment_path: string;
          attachment_type: string;
          author_id?: string | null;
          author_username: string;
          created_at?: string;
          id?: string;
          message_id?: string | null;
          upload_date: string;
        };
        Update: {
          attachment_name?: string;
          attachment_path?: string;
          attachment_type?: string;
          author_id?: string | null;
          author_username?: string;
          created_at?: string;
          id?: string;
          message_id?: string | null;
          upload_date?: string;
        };
        Relationships: [
          {
            foreignKeyName: "qd_screenshot_logs_message_id_fkey";
            columns: ["message_id"];
            isOneToOne: false;
            referencedRelation: "qd_messages";
            referencedColumns: ["id"];
          },
        ];
      };
      qd_verification_events: {
        Row: {
          actor_id: string;
          actor_username: string;
          choice: string;
          created_at: string;
          id: string;
          push_claimed_at: string | null;
          screenshot_id: string;
          screenshot_name: string;
        };
        Insert: {
          actor_id: string;
          actor_username: string;
          choice: string;
          created_at?: string;
          id: string;
          push_claimed_at?: string | null;
          screenshot_id: string;
          screenshot_name: string;
        };
        Update: {
          actor_id?: string;
          actor_username?: string;
          choice?: string;
          created_at?: string;
          id?: string;
          push_claimed_at?: string | null;
          screenshot_id?: string;
          screenshot_name?: string;
        };
        Relationships: [
          {
            foreignKeyName: "qd_verification_events_screenshot_id_fkey";
            columns: ["screenshot_id"];
            isOneToOne: false;
            referencedRelation: "qd_messages";
            referencedColumns: ["id"];
          },
        ];
      };
      qd_verifications: {
        Row: {
          actor_id: string;
          actor_username: string;
          choice: string;
          event_id: string;
          screenshot_id: string;
          updated_at: string;
        };
        Insert: {
          actor_id: string;
          actor_username: string;
          choice: string;
          event_id: string;
          screenshot_id: string;
          updated_at?: string;
        };
        Update: {
          actor_id?: string;
          actor_username?: string;
          choice?: string;
          event_id?: string;
          screenshot_id?: string;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "qd_verifications_event_id_fkey";
            columns: ["event_id"];
            isOneToOne: false;
            referencedRelation: "qd_verification_events";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "qd_verifications_screenshot_id_fkey";
            columns: ["screenshot_id"];
            isOneToOne: true;
            referencedRelation: "qd_messages";
            referencedColumns: ["id"];
          },
        ];
      };
      sheets: {
        Row: {
          created_at: string;
          created_by: string | null;
          description: string;
          id: string;
          name: string;
          updated_at: string;
          url: string;
        };
        Insert: {
          created_at?: string;
          created_by?: string | null;
          description?: string;
          id?: string;
          name: string;
          updated_at?: string;
          url: string;
        };
        Update: {
          created_at?: string;
          created_by?: string | null;
          description?: string;
          id?: string;
          name?: string;
          updated_at?: string;
          url?: string;
        };
        Relationships: [];
      };
      training_materials: {
        Row: {
          category: string;
          created_at: string;
          description: string;
          file_ext: string;
          file_kind: string;
          file_name: string;
          file_size: number;
          id: string;
          mime_type: string;
          storage_bucket: string;
          storage_path: string;
          title: string;
          updated_at: string;
          uploaded_by: string | null;
          uploaded_by_name: string;
        };
        Insert: {
          category?: string;
          created_at?: string;
          description?: string;
          file_ext: string;
          file_kind: string;
          file_name: string;
          file_size: number;
          id?: string;
          mime_type: string;
          storage_bucket?: string;
          storage_path: string;
          title: string;
          updated_at?: string;
          uploaded_by?: string | null;
          uploaded_by_name?: string;
        };
        Update: {
          category?: string;
          created_at?: string;
          description?: string;
          file_ext?: string;
          file_kind?: string;
          file_name?: string;
          file_size?: number;
          id?: string;
          mime_type?: string;
          storage_bucket?: string;
          storage_path?: string;
          title?: string;
          updated_at?: string;
          uploaded_by?: string | null;
          uploaded_by_name?: string;
        };
        Relationships: [];
      };
      user_roles: {
        Row: {
          id: string;
          role: Database["public"]["Enums"]["app_role"];
          user_id: string;
        };
        Insert: {
          id?: string;
          role: Database["public"]["Enums"]["app_role"];
          user_id: string;
        };
        Update: {
          id?: string;
          role?: Database["public"]["Enums"]["app_role"];
          user_id?: string;
        };
        Relationships: [];
      };
    };
    Views: {
      [_ in never]: never;
    };
    Functions: {
      app_has_admin: { Args: never; Returns: boolean };
      has_role: {
        Args: {
          _role: Database["public"]["Enums"]["app_role"];
          _user_id: string;
        };
        Returns: boolean;
      };
      is_project_member: {
        Args: { _project_id: string; _user_id: string };
        Returns: boolean;
      };
      is_team_member: { Args: { _user_id: string }; Returns: boolean };
      qd_verify_screenshot: {
        Args: {
          p_choice: string;
          p_request_id: string;
          p_screenshot_id: string;
        };
        Returns: {
          actor_username: string;
          changed: boolean;
          choice: string;
          event_id: string;
          screenshot_id: string;
          updated_at: string;
        }[];
      };
    };
    Enums: {
      app_role: "admin" | "qc" | "user";
    };
    CompositeTypes: {
      [_ in never]: never;
    };
  };
};

type DatabaseWithoutInternals = Omit<Database, "__InternalSupabase">;

type DefaultSchema = DatabaseWithoutInternals[Extract<keyof Database, "public">];

export type Tables<
  DefaultSchemaTableNameOrOptions extends
    | keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals;
}
  ? (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
      DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])[TableName] extends {
      Row: infer R;
    }
    ? R
    : never
  : DefaultSchemaTableNameOrOptions extends keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
    ? (DefaultSchema["Tables"] & DefaultSchema["Views"])[DefaultSchemaTableNameOrOptions] extends {
        Row: infer R;
      }
      ? R
      : never
    : never;

export type TablesInsert<
  DefaultSchemaTableNameOrOptions extends
    keyof DefaultSchema["Tables"] | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals;
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Insert: infer I;
    }
    ? I
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Insert: infer I;
      }
      ? I
      : never
    : never;

export type TablesUpdate<
  DefaultSchemaTableNameOrOptions extends
    keyof DefaultSchema["Tables"] | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals;
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Update: infer U;
    }
    ? U
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Update: infer U;
      }
      ? U
      : never
    : never;

export type Enums<
  DefaultSchemaEnumNameOrOptions extends
    keyof DefaultSchema["Enums"] | { schema: keyof DatabaseWithoutInternals },
  EnumName extends (DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"]
    : never) = never,
> = DefaultSchemaEnumNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals;
}
  ? DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"][EnumName]
  : DefaultSchemaEnumNameOrOptions extends keyof DefaultSchema["Enums"]
    ? DefaultSchema["Enums"][DefaultSchemaEnumNameOrOptions]
    : never;

export type CompositeTypes<
  PublicCompositeTypeNameOrOptions extends
    keyof DefaultSchema["CompositeTypes"] | { schema: keyof DatabaseWithoutInternals },
  CompositeTypeName extends (PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"]
    : never) = never,
> = PublicCompositeTypeNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals;
}
  ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"][CompositeTypeName]
  : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema["CompositeTypes"]
    ? DefaultSchema["CompositeTypes"][PublicCompositeTypeNameOrOptions]
    : never;

export const Constants = {
  public: {
    Enums: {
      app_role: ["admin", "qc", "user"],
    },
  },
} as const;
