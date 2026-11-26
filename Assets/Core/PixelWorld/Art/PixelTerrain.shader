// Draws the terrain atlas with stepped light: faces turned away from the sun take the away tint, tile tops inside
// the baked terrain shadows take the shadow tint, everything else keeps its texture color.
Shader "PixelWorld/Terrain"
{
    Properties
    {
        [NoScaleOffset] _MainTex ("Terrain atlas", 2D) = "white" {}
    }

    SubShader
    {
        Tags { "RenderType" = "Opaque" "RenderPipeline" = "UniversalPipeline" "Queue" = "Geometry" }

        Pass
        {
            Name "PixelTerrain"
            Tags { "LightMode" = "UniversalForward" }

            HLSLPROGRAM
            #pragma vertex Vertex
            #pragma fragment Fragment
            #include "Packages/com.unity.render-pipelines.universal/ShaderLibrary/Core.hlsl"
            #include "PixelWorld.hlsl"

            TEXTURE2D(_MainTex);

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
                half4 color = PixelLoad(_MainTex, input.uv);
                if (dot(input.normalWS, _PixelSunDirection.xyz) <= 0)
                    color.rgb *= _PixelAwayTint.rgb;
                else if (PixelInCastShadow(input.positionWS.xy))
                    color.rgb *= _PixelShadowTint.rgb;
                return half4(color.rgb, 1);
            }
            ENDHLSL
        }
    }
}
