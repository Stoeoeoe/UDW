// Draws the terrain atlas with stepped light: faces turned away from the sun take the away tint, tile tops inside
// the baked terrain shadows take the shadow tint, everything else keeps its texture color.
// Tops also mark where the terrain changes level next to them (PixelLightTop).
Shader "World/Terrain"
{
    Properties
    {
        [NoScaleOffset] _MainTex ("Terrain atlas", 2D) = "white" {}
        _LipTint ("Lip tint (south drops)", Color) = (1.35, 1.35, 1.2, 1)
        _OutlineTint ("Outline tint (outer edge of level changes)", Color) = (0.32, 0.34, 0.5, 1)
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
            #include "World.hlsl"

            TEXTURE2D(_MainTex);
            half4 _LipTint;
            half4 _OutlineTint;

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
                if (input.normalWS.z < -0.5)
                    return half4(PixelDaylit(PixelLightTop(color.rgb, input.positionWS, input.normalWS, _LipTint.rgb, _OutlineTint.rgb), input.positionWS), 1);
                // Faces turned away from the sun take the away tint; lit faces trace towards the sun from just in front.
                if (dot(input.normalWS, _PixelSunDirection.xyz) <= 0)
                    color.rgb *= _PixelAwayTint.rgb;
                else if (PixelFacesShadowLight(input.normalWS) && PixelInShadowAt(input.positionWS + input.normalWS * 0.01))
                    color.rgb *= _PixelShadowTint.rgb;
                return half4(PixelDaylit(color.rgb, input.positionWS), 1);
            }
            ENDHLSL
        }
    }
}
