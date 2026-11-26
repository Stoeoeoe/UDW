// Draws index textures through palette ramps. Lighting moves whole shades: faces turned away from the sun and tile
// tops inside the baked terrain shadows are darker by a fixed number of shades. Every output color is a palette color.
Shader "PixelWorld/RampTerrain"
{
    Properties
    {
        [NoScaleOffset] _IndexMap ("Index atlas (R shade, G ramp)", 2D) = "black" {}
        [NoScaleOffset] _Palette ("Palette (rows are ramps from the top)", 2D) = "white" {}
        [NoScaleOffset] _ShadowMap ("Shadow map (16 texels per tile)", 2D) = "black" {}
        _SunDirection ("Direction towards the sun", Vector) = (0, 0, -1, 0)
        _ShadowShades ("Shades darker in cast shadow", Integer) = 2
        _AwayShades ("Shades darker facing away from the sun", Integer) = 1
    }

    SubShader
    {
        Tags { "RenderType" = "Opaque" "RenderPipeline" = "UniversalPipeline" "Queue" = "Geometry" }

        Pass
        {
            Name "RampTerrain"
            Tags { "LightMode" = "UniversalForward" }

            HLSLPROGRAM
            #pragma vertex Vertex
            #pragma fragment Fragment
            #include "Packages/com.unity.render-pipelines.universal/ShaderLibrary/Core.hlsl"

            TEXTURE2D(_IndexMap);
            TEXTURE2D(_Palette);
            TEXTURE2D(_ShadowMap);

            CBUFFER_START(UnityPerMaterial)
                float4 _IndexMap_TexelSize;
                float4 _Palette_TexelSize;
                float4 _SunDirection;
                int _ShadowShades;
                int _AwayShades;
            CBUFFER_END

            struct Attributes
            {
                float4 positionOS : POSITION;
                float3 normalOS : NORMAL;
                float2 uv : TEXCOORD0;
            };

            struct Varyings
            {
                float4 positionCS : SV_POSITION;
                float2 uv : TEXCOORD0;
                float3 positionWS : TEXCOORD1;
                float3 normalWS : TEXCOORD2;
            };

            Varyings Vertex(Attributes input)
            {
                Varyings output;
                output.positionWS = TransformObjectToWorld(input.positionOS.xyz);
                output.positionCS = TransformWorldToHClip(output.positionWS);
                output.normalWS = TransformObjectToWorldNormal(input.normalOS);
                output.uv = input.uv;
                return output;
            }

            half4 Fragment(Varyings input) : SV_Target
            {
                float2 index = LOAD_TEXTURE2D(_IndexMap, int2(floor(input.uv * _IndexMap_TexelSize.zw))).rg * 255 + 0.5;
                int shade = (int)index.x;
                int ramp = (int)index.y;

                if (dot(input.normalWS, _SunDirection.xyz) <= 0)
                    shade -= _AwayShades;
                else if (LOAD_TEXTURE2D(_ShadowMap, int2(floor(input.positionWS.xy * 16))).r > 0.5)
                    shade -= _ShadowShades;

                shade = clamp(shade, 0, (int)_Palette_TexelSize.z - 1);
                return LOAD_TEXTURE2D(_Palette, int2(shade, (int)_Palette_TexelSize.w - 1 - ramp));
            }
            ENDHLSL
        }
    }
}
